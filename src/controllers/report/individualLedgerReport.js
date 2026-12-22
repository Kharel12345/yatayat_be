const logger = require("../../config/winstonLoggerConfig");
const { ledgerReportService } = require("../../services/report");
const { resolveBranchScope } = require("../../utils/branchScope");

const getIndividualLedgerReport = async (req, res, next) => {
  try {
    let { fromDate, toDate, ledgerId, branch_id } = req.query;

    const scope = await resolveBranchScope(req, branch_id);
    const filters = {};
    if (ledgerId) filters.ledgerId = ledgerId;
    if (!scope.isAdmin) {
      if (scope.branchId) filters.branch_id = scope.branchId;
      else if (Array.isArray(scope.branchIds) && scope.branchIds.length > 0) filters.branch_ids = scope.branchIds;
    } else if (branch_id) {
      filters.branch_id = branch_id;
    }

    const result = await ledgerReportService.getIndividualLedgerReport(
      fromDate,
      toDate,
      filters
    );

    return res.status(200).json({
      status: true,
      message: "Data found successfully!!!",
      data: result,
    });
  } catch (error) {
    logger.error(
      `{ Api:${req.url}, Error:${error.message}, stack:${error.stack} }`
    );
    return next(error);
  }
};

module.exports = {
  getIndividualLedgerReport,
};
