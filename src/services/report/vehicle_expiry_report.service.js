const sequelize = require("../../../config/database");

const formatDate = (value) => {
  if (!value) return "N/A";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toISOString().split("T")[0];
};

const getVehicleExpiryReport = async (toDate, filters = {}) => {
  try {
    const { billingTitle, billing_title_id, branchId, branchIds } = filters;
    const conditions = [
      "i.status = 1",
      "i.expiry_date IS NOT NULL",
      "v.status = 1",
    ];
    const replacements = { toDate: `${toDate} 23:59:59` };

    if (billing_title_id) {
      conditions.push("i.billing_title_id = :billing_title_id");
      replacements.billing_title_id = billing_title_id;
    } else if (billingTitle) {
      conditions.push("bt.billing_title = :billingTitle");
      replacements.billingTitle = billingTitle;
    }

    if (branchId) {
      conditions.push("v.branchId = :branchId");
      replacements.branchId = branchId;
    } else if (Array.isArray(branchIds) && branchIds.length > 0) {
      conditions.push("v.branchId IN (:branchIds)");
      replacements.branchIds = branchIds;
    }

    const whereSql = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";

    // Use latest active invoice per vehicle. A vehicle is expired only when its
    // latest expiry is <= toDate, preventing renewed vehicles from appearing.
    const [rows] = await sequelize.query(
      `
      SELECT
        i.id,
        i.vehicle_id,
        v.branchId AS branch_id,
        i.expiry_date,
        i.expire_date_bs,
        i.invoice_date,
        i.invoice_date_bs,
        i.invoice_number,
        i.status,
        i.rate,
        i.total_amount,
        v.vehicleNo,
        v.ownerName,
        v.address,
        v.panNo,
        v.membershipNo,
        bt.billing_title,
        b.name AS branch_name
      FROM invoices i
      INNER JOIN (
        SELECT vehicle_id, MAX(expiry_date) AS max_expiry
        FROM invoices
        WHERE status = 1
          AND expiry_date IS NOT NULL
        GROUP BY vehicle_id
        HAVING MAX(expiry_date) <= :toDate
      ) latest ON latest.vehicle_id = i.vehicle_id AND latest.max_expiry = i.expiry_date
      INNER JOIN Vehicles v ON v.id = i.vehicle_id AND v.status = 1
      LEFT JOIN billing_title_info bt ON bt.billing_title_id = i.billing_title_id
      LEFT JOIN branch_info b ON b.branch_id = v.branchId
      ${whereSql}
      ORDER BY i.expiry_date ASC, v.vehicleNo ASC
      `,
      { replacements }
    );

    return rows.map((row) => ({
      key: row.id,
      vehicleNo: row.vehicleNo || "N/A",
      ownerName: row.ownerName || "N/A",
      address: row.address || "N/A",
      panNo: row.panNo || "N/A",
      membershipNo: row.membershipNo || "N/A",
      expiryDate: formatDate(row.expiry_date),
      expiryDateBS: row.expire_date_bs || "N/A",
      lastRenewDate: formatDate(row.invoice_date),
      lastRenewDateBS: row.invoice_date_bs || "N/A",
      billingTitle: row.billing_title || "N/A",
      branch_id: row.branch_id ?? null,
      branchName: row.branch_name || "N/A",
      invoiceNumber: row.invoice_number || "N/A",
      status: row.status,
      rate: row.rate || 0,
      totalAmount: row.total_amount || 0,
    }));
  } catch (error) {
    console.error("Error fetching vehicle expiry report:", error);
    throw new Error("Failed to fetch vehicle expiry report");
  }
};

module.exports = {
  getVehicleExpiryReport,
};