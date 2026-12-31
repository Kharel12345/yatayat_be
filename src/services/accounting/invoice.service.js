const { Op } = require("sequelize");
const {
  NotFoundError,
  ValidationError,
  DatabaseError,
} = require("../../utils/error");
const Nepali_Calendar = require("../../helpers/nepaliCalendar");
const { assertNotBackDate } = require("../../helpers/date");
const TRANSACTION_INDEX_CODE = process.env.TRANSACTION_INDEX_CODE;
const RECEIPT_NO = process.env.RECEIPT_INDEX_CODE;

const {
  Vehicle,
  BillingTitleInfo,
  BillingTitleMappingInfo,
  Operator,
  Driver,
  Helper,
} = require("../../../models/master");
const Invoice = require("../../../models/accounting/invoice.model");
const sequelize = require("../../config/database");
const accounting_transaction_detailModel = require("../../../models/accounting/accounting_transaction_detail.model");
const AccountingTransactionDetail = require("../../../models/accounting/accounting_transaction_detail.model");
const LedgerInfo = require("../../../models/accounting/ledger.model");
const IndexInfo = require("../../../models/master/index_info.model");
const User = require("../../../models/user.model");
const BranchInfo = require("../../../models/branch.model");

const enrichInvoicesWithAuditInfo = async (invoiceRows) => {
  const list = Array.isArray(invoiceRows) ? invoiceRows : [invoiceRows];
  const ids = [...new Set(list.map((inv) => inv?.id).filter(Boolean))];
  if (ids.length === 0) return list;

  const txns = await AccountingTransactionDetail.findAll({
    where: {
      comes_from: "SALES ENTRY",
      table_id: { [Op.in]: ids },
    },
    attributes: ["table_id", "created_by", "branch_id"],
    raw: true,
  });

  const auditByInvoiceId = new Map();
  for (const txn of txns) {
    if (!auditByInvoiceId.has(txn.table_id)) {
      auditByInvoiceId.set(txn.table_id, {
        created_by: txn.created_by ?? null,
        branch_id: txn.branch_id ?? null,
      });
    } else {
      const existing = auditByInvoiceId.get(txn.table_id);
      if (existing.created_by == null && txn.created_by != null) {
        existing.created_by = txn.created_by;
      }
      if (existing.branch_id == null && txn.branch_id != null) {
        existing.branch_id = txn.branch_id;
      }
    }
  }

  const userIds = [
    ...new Set(
      [...auditByInvoiceId.values()]
        .map((a) => a.created_by)
        .filter((v) => v != null)
    ),
  ];
  const branchIds = [
    ...new Set(
      [...auditByInvoiceId.values()]
        .map((a) => a.branch_id)
        .filter((v) => v != null)
    ),
  ];

  const [users, branches] = await Promise.all([
    userIds.length > 0
      ? User.findAll({
          where: { user_id: { [Op.in]: userIds } },
          attributes: ["user_id", "name", "username"],
          raw: true,
        })
      : [],
    branchIds.length > 0
      ? BranchInfo.findAll({
          where: { branch_id: { [Op.in]: branchIds } },
          attributes: ["branch_id", "name"],
          raw: true,
        })
      : [],
  ]);

  const userMap = new Map(users.map((u) => [Number(u.user_id), u]));
  const branchMap = new Map(branches.map((b) => [Number(b.branch_id), b]));

  return list.map((inv) => {
    if (!inv) return inv;
    const plain = typeof inv.toJSON === "function" ? inv.toJSON() : { ...inv };
    const audit = auditByInvoiceId.get(plain.id) || {};
    const createdBy = plain.created_by ?? audit.created_by ?? null;
    const branchId = plain.branch_id ?? audit.branch_id ?? null;
    const createdByUser = createdBy != null ? userMap.get(Number(createdBy)) || null : null;
    const branchInfo = branchId != null ? branchMap.get(Number(branchId)) || null : null;
    return {
      ...plain,
      created_by: createdBy,
      branch_id: branchId,
      createdByUser,
      branchInfo,
    };
  });
};

//for sms
const MessageSetting = require("../../../models/master/message_setting.model");
const { renderTemplate } = require("../../utils/renderTemplete");
const { sendSMS, sendTemplatedSMS } = require("../accounting/sms.service");

const createInvoice = async (invoiceData) => {
  const transaction = await sequelize.transaction();

  try {
    const {
      vehicle_id,
      billing_title_id,
      payment_method,
      remarks,
      bill_date_bs,
      receipt_no,
      expiry_date_bs,
      amount,
      discount,
      status,
      transaction_id,
      cash_ledger_id,
      sales_ledger_id,
      functional_year_id,
      bank_id,
      branch_id,
      created_by,
    } = invoiceData;

    assertNotBackDate(bill_date_bs, 'Bill date (BS)');

    const nepaliCalendar = new Nepali_Calendar();
    const invoice_date = nepaliCalendar.BSToADConvert(bill_date_bs);
    const expire_date = nepaliCalendar.BSToADConvert(expiry_date_bs);

    const vehicle = await Vehicle.findByPk(vehicle_id, { status: 1 });
    if (!vehicle) {
      throw new NotFoundError("Vehicle not found");
    }
    const vechile_ledger_id = vehicle.ledgerId;

    const billingTitle = await BillingTitleInfo.findByPk(billing_title_id, {
      status: 1,
    });
    if (!billingTitle) {
      throw new NotFoundError("Billing title not found");
    }

    // --- discount calculation (fixed amount) ---
    const grossAmount = parseFloat(amount) || 0;
    const discountAmount = parseFloat(discount) || 0;

    if (discountAmount < 0) {
      throw new ValidationError("Discount cannot be negative");
    }
    if (discountAmount > grossAmount) {
      throw new ValidationError(
        `Discount amount (₹${discountAmount.toFixed(2)}) cannot exceed the total amount (₹${grossAmount.toFixed(2)}). Please enter a smaller discount.`
      );
    }

    const netAmount = +(grossAmount - discountAmount).toFixed(2);

    const narration = `Vehicle ${vehicle.vehicleNo || vehicle_id}`;

    const invoice = await Invoice.create(
      {
        invoice_number: receipt_no,
        vehicle_id,
        billing_title_id,
        rate: grossAmount,
        discount_amount: discountAmount,
        total_amount: netAmount,
        expiry_date: expire_date,
        payment_mode: payment_method.toLowerCase(),
        remarks,
        invoice_date: invoice_date || new Date(),
        invoice_date_bs: bill_date_bs,
        expire_date_bs: expiry_date_bs,
        receipt_no,
        status: status,
      },
      { transaction },
    );

    const tableId = invoice.id;

    if (payment_method.toUpperCase() === "CASH") {
      await accounting_transaction_detailModel.create(
        {
          comes_from: "SALES ENTRY",
          ledger_id: cash_ledger_id,
          credit: 0.0,
          debit: netAmount,
          table_id: tableId,
          transaction_id,
          voucher_date_ad: invoice_date,
          voucher_date_bs: bill_date_bs,
          voucher_number: receipt_no,
          voucher_type: "Renew Voucher",
          functional_year_id,
          branch_id,
          narration: `Cash Paid By ${narration}`,
          created_by,
        },
        { transaction },
      );

      await accounting_transaction_detailModel.create(
        {
          comes_from: "SALES ENTRY",
          ledger_id: sales_ledger_id,
          credit: netAmount,
          debit: 0.0,
          table_id: tableId,
          transaction_id,
          voucher_date_ad: invoice_date,
          voucher_date_bs: bill_date_bs,
          voucher_number: receipt_no,
          voucher_type: "Renew Voucher",
          functional_year_id,
          branch_id,
          narration: `Cash Paid By ${narration}`,
          created_by,
        },
        { transaction },
      );
    }

    if (payment_method.toUpperCase() === "CREDIT") {
      await AccountingTransactionDetail.create(
        {
          comes_from: "SALES ENTRY",
          ledger_id: sales_ledger_id,
          credit: netAmount,
          debit: 0.0,
          table_id: tableId,
          transaction_id,
          voucher_date_ad: invoice_date,
          voucher_date_bs: bill_date_bs,
          voucher_number: receipt_no,
          voucher_type: "Renew Voucher",
          functional_year_id,
          branch_id,
          narration: `Credit Sales ${narration}`,
          created_by,
        },
        { transaction },
      );

      await AccountingTransactionDetail.create(
        {
          comes_from: "SALES ENTRY",
          ledger_id: vechile_ledger_id,
          credit: 0.0,
          debit: netAmount,
          table_id: tableId,
          transaction_id,
          voucher_date_ad: invoice_date,
          voucher_date_bs: bill_date_bs,
          voucher_number: receipt_no,
          voucher_type: "Renew Voucher",
          functional_year_id,
          branch_id,
          narration: `Credit Sales ${narration}`,
          created_by,
        },
        { transaction },
      );
    }

    if (["ONLINE", "BANK_TRANSFER", "DIRECT BANK TRANSFER"].includes(payment_method.toUpperCase())) {
      if (!bank_id) {
        throw new ValidationError("bank_id is required for bank/online payments");
      }
      await AccountingTransactionDetail.create(
        {
          comes_from: "SALES ENTRY",
          ledger_id: sales_ledger_id,
          credit: netAmount,
          debit: 0.0,
          table_id: tableId,
          transaction_id,
          voucher_date_ad: invoice_date,
          voucher_date_bs: bill_date_bs,
          voucher_number: receipt_no,
          voucher_type: "Renew Voucher",
          functional_year_id,
          branch_id,
          narration: `Direct Bank Transfer Invoice ${narration}`,
          created_by,
        },
        { transaction },
      );

      await AccountingTransactionDetail.create(
        {
          comes_from: "SALES ENTRY",
          ledger_id: bank_id,
          credit: 0.0,
          debit: netAmount,
          table_id: tableId,
          transaction_id,
          voucher_date_ad: invoice_date,
          voucher_date_bs: bill_date_bs,
          voucher_number: receipt_no,
          voucher_type: "Renew Voucher",
          functional_year_id,
          branch_id,
          narration: `Direct Bank Transfer Sales ${narration}`,
          created_by,
        },
        { transaction },
      );
    }

    await IndexInfo.update(
      { max_id: transaction_id },
      {
        where: {
          index_code: "transaction_id",
          functional_year_id: functional_year_id,
        },
        transaction,
      },
    );

    await IndexInfo.update(
      { max_id: sequelize.literal("max_id + 1") },
      {
        where: {
          index_code: "receipt_no",
          functional_year_id: functional_year_id,
        },
        transaction,
      },
    );

    await transaction.commit();

    (async () => {
      try {
        await sendTemplatedSMS(vehicle.contact, "invoice", {
          CustomerName: vehicle.ownerName,
          BillingTitle: billingTitle.billing_title,
          VehicleNumber: vehicle.vehicleNo,
          Amount: invoice.total_amount,
          ExpireDate: invoice.expire_date_bs,
        });
      } catch (smsErr) {
        console.error(
          `Invoice ${invoice.id} created but SMS failed:`,
          smsErr.message,
        );
      }
    })();

    return invoice;
  } catch (error) {
    await transaction.rollback();
    
    // Better error messages for common issues
    if (error.name === "ValidationError" || error.name === "SequelizeValidationError") {
      throw new ValidationError(error.message);
    }
    
    if (error.name === "NotFoundError") {
      throw new NotFoundError(error.message);
    }
    
    // For any other error, provide a clear message
    throw new Error(`Failed to create invoice: ${error.message}`);
  }
};

// Get all invoices with pagination and filtering
const getInvoices = async (filters = {}) => {
  try {
    const { page = 1, limit = 10, status, vehicle_id, search, created_by, branch_id, branch_ids } = filters;
    const offset = (page - 1) * limit;

    let whereClause = {};

    if (status !== undefined) {
      whereClause.status = Number(status); // ensure numeric
    }

    if (vehicle_id !== undefined) {
      whereClause.vehicle_id = Number(vehicle_id); // ensure numeric
    }

    if (created_by !== undefined || branch_id !== undefined || (Array.isArray(branch_ids) && branch_ids.length > 0)) {
      const txnWhere = { comes_from: "SALES ENTRY" };
      if (created_by !== undefined) {
        txnWhere.created_by = Number(created_by);
      }
      if (branch_id !== undefined) {
        txnWhere.branch_id = Number(branch_id);
      } else if (Array.isArray(branch_ids) && branch_ids.length > 0) {
        txnWhere.branch_id = { [Op.in]: branch_ids.map((n) => Number(n)) };
      }
      const matchingTxns = await AccountingTransactionDetail.findAll({
        where: txnWhere,
        attributes: ["table_id"],
        group: ["table_id"],
        raw: true,
      });
      const matchingInvoiceIds = matchingTxns
        .map((t) => t.table_id)
        .filter((id) => id != null);
      if (matchingInvoiceIds.length === 0) {
        return { invoices: [], count: 0 };
      }
      whereClause.id = { [Op.in]: matchingInvoiceIds };
    }

    if (filters.billing_title_id) {
      whereClause.billing_title_id = Number(filters.billing_title_id);
    }

    if (filters.fromDate || filters.toDate) {
      if (filters.fromDate && filters.toDate) whereClause.invoice_date_bs = { [Op.between]: [filters.fromDate, filters.toDate] };
      else if (filters.fromDate) whereClause.invoice_date_bs = { [Op.gte]: filters.fromDate };
      else if (filters.toDate) whereClause.invoice_date_bs = { [Op.lte]: filters.toDate };
    }

    // Search by vehicle number, receipt/invoice number, or billing title
    if (search && String(search).trim()) {
      const s = `%${String(search).trim()}%`;
      whereClause[Op.or] = [
        { invoice_number: { [Op.like]: s } },
        { receipt_no: { [Op.like]: s } },
        { '$vehicleInfo.vehicleNo$': { [Op.like]: s } },
        { '$billingInfo.billing_title$': { [Op.like]: s } },
      ];
    }

    const { count, rows: invoices } = await Invoice.findAndCountAll({
      where: whereClause,
      include: [
        { model: Vehicle, as: "vehicleInfo", required: false },
        { model: BillingTitleInfo, as: "billingInfo", required: false },
        {
          model: LedgerInfo,
          as: "bankInfo",
          attributes: ["id", "ledgername"],
          required: false, // LEFT JOIN
        },
      ],
      order: [["invoice_date", "DESC"]],
      limit: parseInt(limit),
      offset,
      subQuery: false,
    });

    const enrichedInvoices = await enrichInvoicesWithAuditInfo(invoices);
    return { invoices: enrichedInvoices, count };
  } catch (error) {
    throw new DatabaseError("Error fetching invoices", error);
  }
};

const getInvoiceById = async (id) => {
  try {
    const invoice = await Invoice.findByPk(id, {
      include: [
        {
          model: Vehicle,
          as: "vehicleInfo",
          include: [
            {
              model: Operator,
              as: "operator",
            },
            {
              model: Helper,
              as: "helper",
            },
            {
              model: Driver,
              as: "drivers",
            },
          ],
        },
        {
          model: BillingTitleInfo,
          as: "billingInfo",
        },
      ],
    });

    if (!invoice) {
      throw new NotFoundError("Invoice not found");
    }

    const [enriched] = await enrichInvoicesWithAuditInfo([invoice]);
    return enriched;
  } catch (error) {
    if (error instanceof NotFoundError) throw error;
    throw new DatabaseError("Error fetching invoice", error);
  }
};

// Update invoice
const updateInvoice = async (id, updateData) => {
  const transaction = await sequelize.transaction();

  try {
    const invoice = await Invoice.findByPk(id, { transaction });

    if (!invoice) {
      throw new NotFoundError("Invoice not found");
    }

    // Extract updatable fields
    const {
      vehicle_id,
      billing_title_id,
      amount,
      discount,               
      bill_date_bs,
      expiry_date_bs,
      payment_method,
      bank_id,
      receipt_no,
      functional_year_id,
      branch_id,
      status,
      payment_mode,
      payment_date,
      remarks,
    } = updateData;

    // Validate related entities if changed
    let vehicle = null;
    const newVehicleId = vehicle_id || invoice.vehicle_id;
    if (vehicle_id && vehicle_id !== invoice.vehicle_id) {
      vehicle = await Vehicle.findByPk(vehicle_id);
      if (!vehicle) throw new NotFoundError("Vehicle not found");
    } else {
      vehicle = await Vehicle.findByPk(newVehicleId);
      if (!vehicle) throw new NotFoundError("Vehicle not found");
    }

    if (billing_title_id && billing_title_id !== invoice.billing_title_id) {
      const billing = await BillingTitleInfo.findByPk(billing_title_id);
      if (!billing) throw new NotFoundError("Billing title not found");
    }

    // Convert BS dates if provided
    let newInvoiceDate = invoice.invoice_date;
    let newInvoiceDateBs = invoice.invoice_date_bs;
    let newExpiryDate = invoice.expiry_date;
    let newExpiryDateBs = invoice.expire_date_bs;
    const np = new Nepali_Calendar();
    if (bill_date_bs) {
      // Allow keeping an existing past date, but block changing to a new past date
      if (bill_date_bs !== invoice.invoice_date_bs) {
        assertNotBackDate(bill_date_bs, 'Bill date (BS)');
      }
      newInvoiceDateBs = bill_date_bs;
      newInvoiceDate = np.BSToADConvert(bill_date_bs);
    }
    if (expiry_date_bs) {
      newExpiryDateBs = expiry_date_bs;
      newExpiryDate = np.BSToADConvert(expiry_date_bs);
    }

    // CALCULATE NET AMOUNT WITH DISCOUNT
    const grossAmount =
      amount !== undefined && amount !== ""
        ? parseFloat(amount)
        : parseFloat(invoice.rate || 0);
    const rawDiscount =
      discount !== undefined && discount !== null && discount !== ""
        ? parseFloat(discount)
        : parseFloat(invoice.discount_amount || 0);
    const discountAmount = isNaN(rawDiscount) ? 0 : rawDiscount;
    if (isNaN(grossAmount)) {
      throw new ValidationError("Amount must be a valid number");
    }
    
    // Validate discount
    if (discountAmount < 0) {
      throw new ValidationError("Discount cannot be negative");
    }
    if (discountAmount > grossAmount) {
      throw new ValidationError(
        `Discount amount (₹${discountAmount.toFixed(2)}) cannot exceed the total amount (₹${grossAmount.toFixed(2)})`
      );
    }
    
    const netAmount = +(grossAmount - discountAmount).toFixed(2);

    // Determine payment method/mode changes
    const newPaymentMethod = (
      payment_method ||
      invoice.payment_mode ||
      payment_mode ||
      ""
    )
      .toString()
      .toLowerCase();
    const effectivePaymentMode = newPaymentMethod || invoice.payment_mode;

    // Update accounting entries for this invoice (comes_from = 'SALES ENTRY')
    const entries = await AccountingTransactionDetail.findAll({
      where: { comes_from: "SALES ENTRY", table_id: id },
      transaction,
    });

    if (!entries || entries.length < 2) {
      // In some cases, invoices could be created without entries; we won't hard fail update
      // but will proceed updating invoice only.
    } else {
      // Identify debit and credit rows
      const debitRow = entries.find((e) => parseFloat(e.debit) > 0);
      const creditRow = entries.find((e) => parseFloat(e.credit) > 0);

      const voucherNumber =
        receipt_no ||
        debitRow?.voucher_number ||
        creditRow?.voucher_number ||
        invoice.receipt_no;
      const voucherType =
        debitRow?.voucher_type || creditRow?.voucher_type || "Renew Voucher";

      // Recompute ledgers based on payment mode
      let debitLedgerId = debitRow?.ledger_id;
      let creditLedgerId = creditRow?.ledger_id;

      // Resolve sales ledger mapping
      const salesMap = await LedgerInfo.findOne({
        where: { status: 1, ledgername: { [Op.like]: "%Sales%" } },
      });
      const salesLedgerId = salesMap?.id;

      const functionalYearId =
        functional_year_id ||
        debitRow?.functional_year_id ||
        invoice.functional_year_id;
      const branchId = branch_id || debitRow?.branch_id || invoice.branch_id;

      if (effectivePaymentMode === "cash") {
        // Debit: Cash in Hand, Credit: Sales
        const { ledgerServices } = require("./index");
        const cashLedgerData =
          await ledgerServices.getAssociatedLedgerId("Cash in Hand");
        if (!cashLedgerData?.ledger_id)
          throw new ValidationError(
            "Ledger mapping for 'Cash in Hand' is missing.",
          );
        debitLedgerId = cashLedgerData.ledger_id;
        creditLedgerId = salesLedgerId || creditLedgerId;
      } else if (effectivePaymentMode === "credit") {
        // Debit: Party (vehicle ledger), Credit: Sales
        debitLedgerId = vehicle.ledgerId;
        creditLedgerId = salesLedgerId || creditLedgerId;
      } else if (
        effectivePaymentMode === "bank_transfer" ||
        effectivePaymentMode === "online" ||
        effectivePaymentMode === "direct bank transfer"
      ) {
        // Debit: Bank, Credit: Sales
        if (!bank_id && !(debitRow && parseFloat(debitRow.debit) > 0)) {
          throw new ValidationError(
            "bank_id is required for bank/online payments",
          );
        }
        debitLedgerId = bank_id || debitRow.ledger_id;
        creditLedgerId = salesLedgerId || creditLedgerId;
      }

      // UPDATE ENTRIES WITH NET AMOUNT (after discount)
      if (debitRow) {
        await debitRow.update(
          {
            ledger_id: debitLedgerId,
            debit: netAmount,        // FIXED: Using netAmount
            credit: 0.0,
            voucher_date_ad: newInvoiceDate,
            voucher_date_bs: newInvoiceDateBs,
            voucher_number: voucherNumber,
            voucher_type: voucherType,
            functional_year_id: functionalYearId,
            branch_id: branchId,
            narration: `Renew invoice for vehicle ${newVehicleId}`,
            updated_at: new Date(),
          },
          { transaction },
        );
      }

      if (creditRow) {
        await creditRow.update(
          {
            ledger_id: creditLedgerId,
            credit: netAmount,        
            debit: 0.0,
            voucher_date_ad: newInvoiceDate,
            voucher_date_bs: newInvoiceDateBs,
            voucher_number: voucherNumber,
            voucher_type: voucherType,
            functional_year_id: functionalYearId,
            branch_id: branchId,
            narration: `Renew invoice for vehicle ${newVehicleId}`,
            updated_at: new Date(),
          },
          { transaction },
        );
      }
    }

    // UPDATE MAIN INVOICE WITH BOTH GROSS AND DISCOUNT
    await invoice.update(
      {
        vehicle_id: newVehicleId,
        billing_title_id: billing_title_id || invoice.billing_title_id,
        rate: grossAmount,                    // Store gross amount
        discount_amount: discountAmount,      // Store discount
        total_amount: netAmount,              // Store net amount
        invoice_date: newInvoiceDate,
        invoice_date_bs: newInvoiceDateBs,
        expiry_date: newExpiryDate,
        expire_date_bs: newExpiryDateBs,
        payment_mode: effectivePaymentMode,
        bank_id: bank_id !== undefined ? bank_id : invoice.bank_id,
        receipt_no: receipt_no || invoice.receipt_no,
        status: status !== undefined ? status : invoice.status,
        payment_date:
          payment_date !== undefined ? payment_date : invoice.payment_date,
        remarks: remarks !== undefined ? remarks : invoice.remarks,
        updated_at: new Date(),
      },
      { transaction },
    );

    await transaction.commit();

    // Return updated invoice with associations
    const updatedInvoice = await module.exports.getInvoiceById(id);
    return updatedInvoice;
  } catch (error) {
    await transaction.rollback();
    if (error instanceof NotFoundError) throw error;
    if (error instanceof ValidationError) throw error;
    throw new DatabaseError("Error updating invoice", error);
  }
};

const getInvoicesByVehicle = async (vehicleId, filters = {}) => {
  try {
    const { page = 1, limit = 10 } = filters;
    const offset = (page - 1) * limit;

    const vehicle = await Vehicle.findByPk(vehicleId);
    if (!vehicle) {
      throw new NotFoundError("Vehicle not found");
    }

    const { count, rows: invoices } = await Invoice.findAndCountAll({
      where: { vehicle_id: vehicleId },
      include: [
        {
          model: BillingTitleInfo,
          attributes: ["id", "billing_title", "rate"],
        },
      ],
      order: [["invoice_date", "DESC"]],
      limit: parseInt(limit),
      offset: offset,
    });

    return {
      vehicle,
      invoices,
      pagination: {
        total: count,
        pages: Math.ceil(count / limit),
        page: parseInt(page),
        limit: parseInt(limit),
      },
    };
  } catch (error) {
    if (error instanceof NotFoundError) throw error;
    throw new DatabaseError("Error fetching vehicle invoices", error);
  }
};

// Get renewal reminders
const getRenewalReminders = async (days = 7, filters = {}) => {
  try {
    const startDate = new Date();
    startDate.setHours(0, 0, 0, 0);
    const targetDate = new Date(startDate);
    targetDate.setDate(targetDate.getDate() + parseInt(days, 10));
    targetDate.setHours(23, 59, 59, 999);

    const { billingTitle, billing_title_id, branchId, branchIds } = filters;
    const where = {
      expiry_date: {
        [Op.between]: [startDate, targetDate],
      },
      status: 1,
      // Only show the vehicle's latest active expiry (exclude renewed/replaced invoices).
      [Op.and]: [
        sequelize.literal(`NOT EXISTS (
            SELECT 1 FROM invoices AS newer
            WHERE newer.vehicle_id = \`Invoice\`.\`vehicle_id\`
              AND newer.status = 1
              AND newer.expiry_date IS NOT NULL
              AND newer.expiry_date > \`Invoice\`.\`expiry_date\`
          )`),
      ],
    };

    if (billing_title_id) {
      where.billing_title_id = billing_title_id;
    }

    const vehicleWhere = { status: 1 };
    if (branchId) {
      vehicleWhere.branchId = branchId;
    } else if (Array.isArray(branchIds) && branchIds.length > 0) {
      vehicleWhere.branchId = { [Op.in]: branchIds };
    }

    const billingInclude = {
      model: BillingTitleInfo,
      as: "billingInfo",
    };
    if (!billing_title_id && billingTitle) {
      billingInclude.where = { billing_title: billingTitle };
      billingInclude.required = true;
    }

    const invoices = await Invoice.findAll({
      where,
      include: [
        {
          model: Vehicle,
          as: "vehicleInfo",
          where: vehicleWhere,
          required: true,
        },
        billingInclude,
      ],
      order: [["expiry_date", "ASC"]],
    });

    const reminderBranchIds = [
      ...new Set(
        invoices
          .map((inv) => inv?.vehicleInfo?.branchId)
          .filter((v) => v != null)
      ),
    ];
    const branches = reminderBranchIds.length
      ? await BranchInfo.findAll({
          where: { branch_id: { [Op.in]: reminderBranchIds } },
          attributes: ["branch_id", "name"],
          raw: true,
        })
      : [];
    const branchMap = new Map(branches.map((b) => [Number(b.branch_id), b]));

    return invoices.map((inv) => {
      const plain = typeof inv.toJSON === "function" ? inv.toJSON() : { ...inv };
      const bId = plain?.vehicleInfo?.branchId ?? null;
      return {
        ...plain,
        branch_id: bId,
        branchInfo: bId != null ? branchMap.get(Number(bId)) || null : null,
      };
    });
  } catch (error) {
    throw new DatabaseError("Error fetching renewal reminders", error);
  }
};

// Get dashboard statistics
const getDashboardStats = async () => {
  try {
    const totalInvoices = await Invoice.count();
    const pendingInvoices = await Invoice.count({
      where: { status: "pending" },
    });
    const paidInvoices = await Invoice.count({ where: { status: "paid" } });
    const overdueInvoices = await Invoice.count({
      where: { status: "overdue" },
    });

    const totalRevenue = await Invoice.sum("rate", {
      where: { status: "paid" },
    });
    const monthlyRevenue = await Invoice.sum("rate", {
      where: {
        status: "paid",
        payment_date: {
          [Op.gte]: new Date(
            new Date().getFullYear(),
            new Date().getMonth(),
            1,
          ),
        },
      },
    });

    return {
      totalInvoices,
      pendingInvoices,
      paidInvoices,
      overdueInvoices,
      totalRevenue: totalRevenue || 0,
      monthlyRevenue: monthlyRevenue || 0,
    };
  } catch (error) {
    throw new DatabaseError("Error fetching dashboard statistics", error);
  }
};

const getVehicleExpiryDate = async (data) => {
  try {
    const result = await Invoice.findOne({
      where: {
        vehicle_id: data.vehicle_id,
        status: 1,
      },
      order: [["created_at", "DESC"]],
    });
    return result?.dataValues || null;
  } catch (error) {
    throw new DatabaseError("Error fetching vehicle expiry date", error);
  }
};

const updatePaymentStatus = async (id, status) => {
  try {
    const invoice = await Invoice.findByPk(id);
    if (!invoice) {
      throw new NotFoundError("Invoice not found");
    }
    invoice.status = status.status;
    await invoice.save();
    return invoice;
  } catch (error) {
    if (error instanceof NotFoundError) throw error;
    throw new DatabaseError("Error updating payment status", error);
  }
};

const deleteInvoice = async (id) => {
  try {
    const invoice = await Invoice.findByPk(id);
    if (!invoice) {
      throw new NotFoundError("Invoice not found");
    }
    invoice.status = 0;
    await invoice.save();
    return invoice;
  } catch (error) {
    if (error instanceof NotFoundError) throw error;
    throw new DatabaseError("Error deleting invoice", error);
  }
};

module.exports = {
  createInvoice,
  getInvoices,
  getInvoiceById,
  updateInvoice,
  getInvoicesByVehicle,
  getRenewalReminders,
  getDashboardStats,
  getVehicleExpiryDate,
  updatePaymentStatus,
  deleteInvoice,
};
