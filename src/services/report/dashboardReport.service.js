const sequelize = require("../../config/database");
const { QueryTypes, Op } = require("sequelize");
const { Vehicle } = require("../../../models/master");
const LedgerInfo = require("../../../models/accounting/ledger.model");
const AccountingTransactionDetail = require("../../../models/accounting/accounting_transaction_detail.model");
const User = require("../../../models/user.model");
const UserBranchInfo = require("../../../models/userbranch.model");
const BranchInfo = require("../../../models/branch.model");

const REPORT_DAYS = 14;
const EXPIRY_ALERT_DAYS = 7;

const formatKathmanduDate = (date) => {
    const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Kathmandu",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
    }).formatToParts(date);
    const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
    return `${values.year}-${values.month}-${values.day}`;
};

const addDays = (dateString, days) => {
    const date = new Date(`${dateString}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
};

const getBranchScope = async (userId) => {
    const user = await User.findByPk(userId, {
        attributes: ["user_id", "user_type"],
    });
    if (!user) throw new Error("Dashboard user was not found");

    // Admin/head office => full access
    if (String(user.user_type).toLowerCase() === "admin" || Number(user.user_id) === 1) return null;

    const assignments = await UserBranchInfo.findAll({
        attributes: ["branch_id"],
        where: { user_id: userId, status: 1 },
        raw: true,
    });
    const ids = [...new Set(assignments.map(({ branch_id }) => Number(branch_id)).filter(Number.isFinite))];
    // No branch assigned => treat as head office (full access)
    if (ids.length === 0) return null;
    return ids;
};

const emptyReport = (today, seriesStart) => ({
    schemaVersion: 2,
    totalActiveVehicles: 0,
    totalExpiredVehicles: 0,
    totalAmountToday: 0,
    totalCashAmount: 0,
    totalBankAmount: 0,
    collectionsByDay: Array.from({ length: REPORT_DAYS }, (_, index) => ({
        date: addDays(seriesStart, index), cash: 0, bank: 0, total: 0,
    })),
    registrationsByDay: Array.from({ length: REPORT_DAYS }, (_, index) => ({
        date: addDays(seriesStart, index), registrations: 0,
    })),
    alerts: {
        expiredVehicles: 0,
        expiringWithin7Days: 0,
        upcomingVehicles: [],
    },
    generatedAt: new Date().toISOString(),
    asOfDate: today,
});

const resolveEffectiveBranchIds = async (userId, options = {}) => {
    const { branchId, branchIds: explicitBranchIds } = options;
    const baseBranchIds = await getBranchScope(userId);
    if (branchId) {
        const target = Number(branchId);
        if (Array.isArray(baseBranchIds) && !baseBranchIds.includes(target)) {
            return [];
        }
        return [target];
    }
    if (Array.isArray(explicitBranchIds) && explicitBranchIds.length > 0) {
        const normalized = explicitBranchIds.map(Number).filter(Number.isFinite);
        if (Array.isArray(baseBranchIds)) {
            return normalized.filter((id) => baseBranchIds.includes(id));
        }
        return normalized;
    }
    return baseBranchIds;
};

const getDashboardReport = async (userId, options = {}) => {
    const today = formatKathmanduDate(new Date());
    const seriesStart = addDays(today, -(REPORT_DAYS - 1));
    const targetDate = addDays(today, EXPIRY_ALERT_DAYS);
    const branchIds = await resolveEffectiveBranchIds(userId, options);

    // Fail closed for non-admin users without an active branch assignment.
    if (Array.isArray(branchIds) && branchIds.length === 0) {
        return { ...emptyReport(today, seriesStart), branchSummary: [] };
    }

    const branchCondition = Array.isArray(branchIds)
        ? "AND v.branchId IN (:branchIds)"
        : "";
    const transactionBranchCondition = Array.isArray(branchIds)
        ? "AND atd.branch_id IN (:branchIds)"
        : "";
    const replacements = Array.isArray(branchIds) ? { branchIds } : {};

    try {
        const vehicleWhere = { status: 1 };
        if (Array.isArray(branchIds)) vehicleWhere.branchId = { [Op.in]: branchIds };

        const totalActiveVehicles = await Vehicle.count({ where: vehicleWhere });

        const branchListWhere = { status: 1 };
        if (Array.isArray(branchIds)) branchListWhere.branch_id = { [Op.in]: branchIds };

        const [
            expiredResult,
            expiringResult,
            upcomingVehicles,
            collectionRows,
            registrationRows,
            allBranches,
            activeByBranch,
            expiredByBranch,
            collectionsByBranch,
        ] = await Promise.all([
            sequelize.query(
                `SELECT COUNT(*) AS count FROM (
                    SELECT i.vehicle_id, MAX(i.expiry_date) AS latest_expiry
                    FROM invoices i
                    INNER JOIN Vehicles v ON v.id = i.vehicle_id AND v.status = 1
                    WHERE i.status = 1 AND i.expiry_date IS NOT NULL ${branchCondition}
                    GROUP BY i.vehicle_id
                    HAVING MAX(i.expiry_date) < :today
                ) expired`,
                { replacements: { ...replacements, today }, type: QueryTypes.SELECT }
            ),
            sequelize.query(
                `SELECT COUNT(*) AS count FROM (
                    SELECT i.vehicle_id, MAX(i.expiry_date) AS latest_expiry
                    FROM invoices i
                    INNER JOIN Vehicles v ON v.id = i.vehicle_id AND v.status = 1
                    WHERE i.status = 1 AND i.expiry_date IS NOT NULL ${branchCondition}
                    GROUP BY i.vehicle_id
                    HAVING MAX(i.expiry_date) >= :today
                       AND MAX(i.expiry_date) < DATE_ADD(:targetDate, INTERVAL 1 DAY)
                ) expiring`,
                { replacements: { ...replacements, today, targetDate }, type: QueryTypes.SELECT }
            ),
            sequelize.query(
                `SELECT v.id, v.vehicleNo, v.ownerName, v.branchId AS branch_id, b.name AS branch_name, i.expiry_date, i.expire_date_bs
                 FROM invoices i
                 INNER JOIN (
                    SELECT i2.vehicle_id, MAX(i2.id) AS latest_id
                    FROM invoices i2
                    INNER JOIN (
                        SELECT vehicle_id, MAX(expiry_date) AS latest_expiry
                        FROM invoices
                        WHERE status = 1 AND expiry_date IS NOT NULL
                        GROUP BY vehicle_id
                    ) max_expiry ON max_expiry.vehicle_id = i2.vehicle_id
                        AND max_expiry.latest_expiry = i2.expiry_date
                    WHERE i2.status = 1
                    GROUP BY i2.vehicle_id
                 ) latest ON latest.latest_id = i.id
                 INNER JOIN Vehicles v ON v.id = i.vehicle_id AND v.status = 1
                 LEFT JOIN branch_info b ON b.branch_id = v.branchId
                 WHERE i.status = 1 AND i.expiry_date IS NOT NULL
                   AND i.expiry_date >= :today
                   AND i.expiry_date < DATE_ADD(:targetDate, INTERVAL 1 DAY) ${branchCondition}
                 ORDER BY i.expiry_date ASC, v.vehicleNo ASC LIMIT 8`,
                { replacements: { ...replacements, today, targetDate }, type: QueryTypes.SELECT }
            ),
            sequelize.query(
                `SELECT DATE_FORMAT(atd.voucher_date_ad, '%Y-%m-%d') AS date,
                        SUM(CASE WHEN lg.ledger_group_name = 'Cash in Hand' THEN atd.debit ELSE 0 END) AS cash,
                        SUM(CASE WHEN lg.ledger_group_name = 'Bank Account' THEN atd.debit ELSE 0 END) AS bank
                 FROM accounting_transaction_detail atd
                 INNER JOIN accounting_ledgerinfo li ON li.id = atd.ledger_id
                 INNER JOIN accounting_ledgergroup lg ON lg.id = li.master_ledger_group_id
                 WHERE atd.status = 1 AND atd.debit > 0
                   AND (
                     (atd.comes_from = 'SALES ENTRY' AND EXISTS (
                       SELECT 1 FROM invoices invoice_row
                       WHERE invoice_row.id = atd.table_id AND invoice_row.status = 1
                     )) OR
                     (atd.comes_from = 'CASH RECEIPT' AND EXISTS (
                       SELECT 1 FROM cash_invoice cash_row
                       WHERE cash_row.id = atd.table_id AND cash_row.status = 1
                     ))
                   )
                   AND lg.ledger_group_name IN ('Cash in Hand', 'Bank Account')
                   AND atd.voucher_date_ad BETWEEN :seriesStart AND :today ${transactionBranchCondition}
                 GROUP BY DATE(atd.voucher_date_ad) ORDER BY DATE(atd.voucher_date_ad)`,
                { replacements: { ...replacements, seriesStart, today }, type: QueryTypes.SELECT }
            ),
            sequelize.query(
                `SELECT DATE_FORMAT(v.createdAt, '%Y-%m-%d') AS date, COUNT(*) AS registrations
                 FROM Vehicles v
                 WHERE v.status = 1 AND DATE(v.createdAt) BETWEEN :seriesStart AND :today ${branchCondition}
                 GROUP BY DATE(v.createdAt) ORDER BY DATE(v.createdAt)`,
                { replacements: { ...replacements, seriesStart, today }, type: QueryTypes.SELECT }
            ),
            BranchInfo.findAll({
                where: branchListWhere,
                attributes: ["branch_id", "name"],
                order: [["name", "ASC"]],
                raw: true,
            }),
            sequelize.query(
                `SELECT v.branchId AS branch_id, COUNT(*) AS count
                 FROM Vehicles v
                 WHERE v.status = 1 ${branchCondition}
                 GROUP BY v.branchId`,
                { replacements, type: QueryTypes.SELECT }
            ),
            sequelize.query(
                `SELECT branch_id, COUNT(*) AS count FROM (
                    SELECT i.vehicle_id, v.branchId AS branch_id, MAX(i.expiry_date) AS latest_expiry
                    FROM invoices i
                    INNER JOIN Vehicles v ON v.id = i.vehicle_id AND v.status = 1
                    WHERE i.status = 1 AND i.expiry_date IS NOT NULL ${branchCondition}
                    GROUP BY i.vehicle_id, v.branchId
                    HAVING MAX(i.expiry_date) < :today
                 ) expired_branch
                 GROUP BY branch_id`,
                { replacements: { ...replacements, today }, type: QueryTypes.SELECT }
            ),
            sequelize.query(
                `SELECT atd.branch_id,
                        SUM(CASE WHEN lg.ledger_group_name = 'Cash in Hand' THEN atd.debit ELSE 0 END) AS cash,
                        SUM(CASE WHEN lg.ledger_group_name = 'Bank Account' THEN atd.debit ELSE 0 END) AS bank
                 FROM accounting_transaction_detail atd
                 INNER JOIN accounting_ledgerinfo li ON li.id = atd.ledger_id
                 INNER JOIN accounting_ledgergroup lg ON lg.id = li.master_ledger_group_id
                 WHERE atd.status = 1 AND atd.debit > 0
                   AND (
                     (atd.comes_from = 'SALES ENTRY' AND EXISTS (
                       SELECT 1 FROM invoices invoice_row
                       WHERE invoice_row.id = atd.table_id AND invoice_row.status = 1
                     )) OR
                     (atd.comes_from = 'CASH RECEIPT' AND EXISTS (
                       SELECT 1 FROM cash_invoice cash_row
                       WHERE cash_row.id = atd.table_id AND cash_row.status = 1
                     ))
                   )
                   AND lg.ledger_group_name IN ('Cash in Hand', 'Bank Account')
                   AND atd.voucher_date_ad = :today ${transactionBranchCondition}
                 GROUP BY atd.branch_id`,
                { replacements: { ...replacements, today }, type: QueryTypes.SELECT }
            ),
        ]);

        const collectionsByDate = new Map(collectionRows.map((row) => [row.date, {
            cash: Number(row.cash || 0),
            bank: Number(row.bank || 0),
        }]));
        const registrationsByDate = new Map(registrationRows.map((row) => [row.date, Number(row.registrations || 0)]));
        const collectionsByDay = Array.from({ length: REPORT_DAYS }, (_, index) => {
            const date = addDays(seriesStart, index);
            const amounts = collectionsByDate.get(date) || { cash: 0, bank: 0 };
            return { date, ...amounts, total: amounts.cash + amounts.bank };
        });
        const registrationsByDay = Array.from({ length: REPORT_DAYS }, (_, index) => {
            const date = addDays(seriesStart, index);
            return { date, registrations: registrationsByDate.get(date) || 0 };
        });

        const totalCashAmount = collectionsByDate.get(today)?.cash || 0;
        const totalBankAmount = collectionsByDate.get(today)?.bank || 0;
        const expiredVehicles = Number(expiredResult[0]?.count || 0);
        const expiringWithin7Days = Number(expiringResult[0]?.count || 0);

        const activeMap = new Map(activeByBranch.map((r) => [Number(r.branch_id), Number(r.count || 0)]));
        const expiredMap = new Map(expiredByBranch.map((r) => [Number(r.branch_id), Number(r.count || 0)]));
        const collectionBranchMap = new Map(collectionsByBranch.map((r) => [Number(r.branch_id), {
            cash: Number(r.cash || 0),
            bank: Number(r.bank || 0),
        }]));
        const branchSummary = allBranches.map((b) => {
            const id = Number(b.branch_id);
            const col = collectionBranchMap.get(id) || { cash: 0, bank: 0 };
            return {
                branch_id: id,
                branch_name: b.name || `Branch ${id}`,
                activeVehicles: activeMap.get(id) || 0,
                expiredVehicles: expiredMap.get(id) || 0,
                todayCash: col.cash,
                todayBank: col.bank,
                todayTotal: col.cash + col.bank,
            };
        });

        return {
            schemaVersion: 2,
            totalActiveVehicles,
            totalExpiredVehicles: expiredVehicles,
            // Collections are cash/bank debits recorded in accounting, not invoice totals.
            totalAmountToday: totalCashAmount + totalBankAmount,
            totalCashAmount,
            totalBankAmount,
            collectionsByDay,
            registrationsByDay,
            branchSummary,
            alerts: { expiredVehicles, expiringWithin7Days, upcomingVehicles },
            generatedAt: new Date().toISOString(),
            asOfDate: today,
        };
    } catch (error) {
        error.message = `Failed to fetch dashboard report: ${error.message}`;
        throw error;
    }
};

const getDashboardReportDetails = async ({ userId, metric, page = 1, limit = 10, branchId, branchIds: explicitBranchIds }) => {
    const allowedMetrics = new Set([
        "activeVehicles",
        "expiredVehicles",
        "collectionsToday",
        "cashCollectedToday",
        "renewalsDueIn7Days",
    ]);
    if (!allowedMetrics.has(metric)) throw new Error("Unsupported dashboard detail metric");

    const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
    const safeLimit = Math.min(100, Math.max(1, Number.parseInt(limit, 10) || 10));
    const offset = (safePage - 1) * safeLimit;
    const branchIds = await resolveEffectiveBranchIds(userId, { branchId, branchIds: explicitBranchIds });
    if (Array.isArray(branchIds) && branchIds.length === 0) {
        return { rows: [], total: 0, page: safePage, limit: safeLimit };
    }

    if (metric === "activeVehicles") {
        const where = { status: 1 };
        if (Array.isArray(branchIds)) where.branchId = { [Op.in]: branchIds };
        const result = await Vehicle.findAndCountAll({
            where,
            attributes: ["id", "vehicleNo", "ownerName", "contact", "organization", "registrationDate", "membershipNo", "branchId"],
            order: [["vehicleNo", "ASC"]],
            limit: safeLimit,
            offset,
        });
        const bIds = [...new Set(result.rows.map((r) => r.branchId).filter((v) => v != null))];
        const bRows = bIds.length
            ? await BranchInfo.findAll({ where: { branch_id: { [Op.in]: bIds } }, attributes: ["branch_id", "name"], raw: true })
            : [];
        const bMap = new Map(bRows.map((b) => [Number(b.branch_id), b.name]));
        const rows = result.rows.map((r) => {
            const plain = typeof r.toJSON === "function" ? r.toJSON() : { ...r };
            return { ...plain, branch_name: plain.branchId != null ? bMap.get(Number(plain.branchId)) || null : null };
        });
        return { rows, total: result.count, page: safePage, limit: safeLimit };
    }

    const today = formatKathmanduDate(new Date());
    const targetDate = addDays(today, EXPIRY_ALERT_DAYS);
    const replacements = { today, targetDate, limit: safeLimit, offset };
    const vehicleBranchCondition = Array.isArray(branchIds) ? "AND v.branchId IN (:branchIds)" : "";
    const transactionBranchCondition = Array.isArray(branchIds) ? "AND atd.branch_id IN (:branchIds)" : "";
    if (Array.isArray(branchIds)) replacements.branchIds = branchIds;

    if (metric === "expiredVehicles" || metric === "renewalsDueIn7Days") {
        const expiryCondition = metric === "expiredVehicles"
            ? "i.expiry_date < :today"
            : "i.expiry_date >= :today AND i.expiry_date < DATE_ADD(:targetDate, INTERVAL 1 DAY)";
        const rowsSql = `
            SELECT v.id, v.vehicleNo, v.ownerName, v.contact, v.branchId AS branch_id, b.name AS branch_name,
                   i.invoice_number, i.expiry_date, i.expire_date_bs, bt.billing_title
            FROM invoices i
            INNER JOIN (
                SELECT i2.vehicle_id, MAX(i2.id) AS latest_id
                FROM invoices i2
                INNER JOIN (
                    SELECT vehicle_id, MAX(expiry_date) AS latest_expiry
                    FROM invoices WHERE status = 1 AND expiry_date IS NOT NULL
                    GROUP BY vehicle_id
                ) max_expiry ON max_expiry.vehicle_id = i2.vehicle_id
                    AND max_expiry.latest_expiry = i2.expiry_date
                WHERE i2.status = 1
                GROUP BY i2.vehicle_id
            ) latest ON latest.latest_id = i.id
            INNER JOIN Vehicles v ON v.id = i.vehicle_id AND v.status = 1
            LEFT JOIN branch_info b ON b.branch_id = v.branchId
            LEFT JOIN billing_title_info bt ON bt.billing_title_id = i.billing_title_id
            WHERE i.status = 1 AND i.expiry_date IS NOT NULL AND ${expiryCondition} ${vehicleBranchCondition}`;
        const countRows = await sequelize.query(
            `SELECT COUNT(*) AS total FROM (${rowsSql}) dashboard_details`,
            { replacements, type: QueryTypes.SELECT }
        );
        const rows = await sequelize.query(
            `${rowsSql} ORDER BY i.expiry_date ASC, v.vehicleNo ASC LIMIT :limit OFFSET :offset`,
            { replacements, type: QueryTypes.SELECT }
        );
        return { rows, total: Number(countRows[0]?.total || 0), page: safePage, limit: safeLimit };
    }

    const ledgerCondition = metric === "cashCollectedToday"
        ? "AND lg.ledger_group_name = 'Cash in Hand'"
        : "AND lg.ledger_group_name IN ('Cash in Hand', 'Bank Account')";
    const rowsSql = `
        SELECT atd.id, atd.voucher_number, atd.voucher_date_ad, atd.voucher_date_bs,
               atd.branch_id, b.name AS branch_name,
               atd.debit AS amount, lg.ledger_group_name AS paymentType,
               COALESCE(invoice_vehicle.vehicleNo, cash_vehicle.vehicleNo) AS vehicleNo,
               COALESCE(invoice_vehicle.ownerName, cash_vehicle.ownerName) AS ownerName,
               COALESCE(invoice_row.invoice_number, cash_row.receipt_no) AS referenceNumber
        FROM accounting_transaction_detail atd
        INNER JOIN accounting_ledgerinfo li ON li.id = atd.ledger_id
        INNER JOIN accounting_ledgergroup lg ON lg.id = li.master_ledger_group_id
        LEFT JOIN branch_info b ON b.branch_id = atd.branch_id
        LEFT JOIN invoices invoice_row ON atd.comes_from = 'SALES ENTRY'
            AND invoice_row.id = atd.table_id AND invoice_row.status = 1
        LEFT JOIN Vehicles invoice_vehicle ON invoice_vehicle.id = invoice_row.vehicle_id
        LEFT JOIN cash_invoice cash_row ON atd.comes_from = 'CASH RECEIPT'
            AND cash_row.id = atd.table_id AND cash_row.status = 1
        LEFT JOIN Vehicles cash_vehicle ON cash_vehicle.id = cash_row.vehicle_id
        WHERE atd.status = 1 AND atd.debit > 0 AND atd.voucher_date_ad = :today
          AND ((atd.comes_from = 'SALES ENTRY' AND invoice_row.id IS NOT NULL)
            OR (atd.comes_from = 'CASH RECEIPT' AND cash_row.id IS NOT NULL))
          ${ledgerCondition} ${transactionBranchCondition}`;
    const countRows = await sequelize.query(
        `SELECT COUNT(*) AS total FROM (${rowsSql}) dashboard_details`,
        { replacements, type: QueryTypes.SELECT }
    );
    const rows = await sequelize.query(
        `${rowsSql} ORDER BY atd.voucher_date_ad DESC, atd.id DESC LIMIT :limit OFFSET :offset`,
        { replacements, type: QueryTypes.SELECT }
    );
    return { rows, total: Number(countRows[0]?.total || 0), page: safePage, limit: safeLimit };
};



const searchDashboardLedgers = async ({ userId, search = "", branchId, branchIds: explicitBranchIds }) => {
    const branchIds = await resolveEffectiveBranchIds(userId, { branchId, branchIds: explicitBranchIds });
    if (Array.isArray(branchIds) && branchIds.length === 0) return [];

    const query = String(search || "").trim();
    if (query.length < 2) return [];
    const where = { status: 1, ledgername: { [Op.like]: `%${query}%` } };
    if (Array.isArray(branchIds)) where.branch_id = { [Op.in]: branchIds };
    return LedgerInfo.findAll({
        where,
        attributes: ["id", "ledgername", "ledger_type", "branch_id"],
        order: [["ledgername", "ASC"]],
        limit: 15,
        raw: true,
    });
};

const getDashboardLedgerDetails = async ({ userId, ledgerId, fromDate, toDate, branchId, branchIds: explicitBranchIds }) => {
    const branchIds = await resolveEffectiveBranchIds(userId, { branchId, branchIds: explicitBranchIds });
    if (Array.isArray(branchIds) && branchIds.length === 0) {
        return { ledger: null, rows: [], total: 0, totalDebit: 0, totalCredit: 0 };
    }

    const safeLedgerId = Number.parseInt(ledgerId, 10);
    if (!Number.isInteger(safeLedgerId) || safeLedgerId <= 0) throw new Error("A valid ledger is required");
    const datePattern = /^\d{4}-\d{2}-\d{2}$/;
    if (!datePattern.test(fromDate || "") || !datePattern.test(toDate || "") || fromDate > toDate) {
        throw new Error("Valid from and to dates are required");
    }

    const ledgerWhere = { id: safeLedgerId, status: 1 };
    if (Array.isArray(branchIds)) ledgerWhere.branch_id = { [Op.in]: branchIds };
    const ledger = await LedgerInfo.findOne({
        where: ledgerWhere,
        attributes: ["id", "ledgername", "ledger_type", "branch_id", "opening_balance", "opening_balance_date"],
        raw: true,
    });
    if (!ledger) throw new Error("Ledger not found in your assigned branches");

    const transactionWhere = {
        ledger_id: safeLedgerId,
        status: 1,
        voucher_date_ad: { [Op.between]: [fromDate, toDate] },
    };
    if (Array.isArray(branchIds)) transactionWhere.branch_id = { [Op.in]: branchIds };

    const { count, rows } = await AccountingTransactionDetail.findAndCountAll({
        where: transactionWhere,
        attributes: ["id", "voucher_number", "voucher_type", "voucher_date_ad", "voucher_date_bs", "debit", "credit", "narration", "particular"],
        order: [["voucher_date_ad", "DESC"], ["id", "DESC"]],
        limit: 200,
        raw: true,
    });
    const totals = await AccountingTransactionDetail.findOne({
        where: transactionWhere,
        attributes: [
            [sequelize.fn("COALESCE", sequelize.fn("SUM", sequelize.col("debit")), 0), "totalDebit"],
            [sequelize.fn("COALESCE", sequelize.fn("SUM", sequelize.col("credit")), 0), "totalCredit"],
        ],
        raw: true,
    });

    return {
        ledger,
        rows,
        total: count,
        truncated: count > rows.length,
        totalDebit: Number(totals?.totalDebit || 0),
        totalCredit: Number(totals?.totalCredit || 0),
    };
};

module.exports = { getDashboardReport, getDashboardReportDetails, searchDashboardLedgers, getDashboardLedgerDetails };
