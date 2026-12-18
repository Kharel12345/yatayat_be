const logger = require("../../config/winstonLoggerConfig");
const Nepali_Calendar = require("../../helpers/nepaliCalendar");
const { vehicleExpiryReportService } = require("../../services/report");
const { resolveBranchScope } = require("../../utils/branchScope");

const getVehicleExpiryReport = async (req, res, next) => {
  try {
    const { toDate, billingTitle, billing_title, billing_title_id, branch_id } = req.query;
    if (!toDate) {
      return res.status(400).json({ status: false, message: "toDate is required" });
    }

    const scope = await resolveBranchScope(req, branch_id);

    const year = parseInt(String(toDate).slice(0, 4), 10);
    // Dashboard/mobile send AD (e.g. 2026-..); report page sends BS (e.g. 2082-..).
    const adDate = year < 2070 ? String(toDate).slice(0, 10) : new Nepali_Calendar().BSToADConvert(toDate);

    const result = await vehicleExpiryReportService.getVehicleExpiryReport(adDate, {
      billingTitle: billingTitle || billing_title || undefined,
      billing_title_id: billing_title_id ? Number(billing_title_id) : undefined,
      branchId: scope.branchId,
      branchIds: scope.branchIds,
    });

    return res.status(200).json({
      status: true,
      message: "Vehicle expiry report fetched successfully",
      data: result,
    });
  } catch (error) {
    logger.error(
      `{ Api:${req.url}, Error:${error.message}, stack:${error.stack} }`
    );
    if (error.statusCode) {
      return res.status(error.statusCode).json({ status: false, message: error.message });
    }
    return next(error);
  }
};

module.exports = {
  getVehicleExpiryReport,
};