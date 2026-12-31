const logger = require("../../config/winstonLoggerConfig");
const { dashboardReportServices } = require("../../services/report");
const Nepali_Calendar = require("../../helpers/nepaliCalendar");
const { resolveBranchScope } = require("../../utils/branchScope");

const parseBranchId = (raw) => {
    if (raw === undefined || raw === null || raw === "") return undefined;
    const n = Number.parseInt(raw, 10);
    return Number.isInteger(n) && n > 0 ? n : undefined;
};

const getDashboardReport = async (req, res, next) => {
    try {
        const requestedBranchId = parseBranchId(req.query.branch_id);
        const scope = await resolveBranchScope(req, requestedBranchId);
        const result = await dashboardReportServices.getDashboardReport(req.user.user_id, {
            branchId: scope.branchId,
            branchIds: scope.branchIds,
        });
        return res.status(200).json({
            status: true,
            message: "Dashboard data loaded successfully",
            data: result,
        });
    } catch (error) {
        logger.error(`{ Api:${req.url}, Error:${error.message}, stack:${error.stack} }`);
        if (error.statusCode) {
            return res.status(error.statusCode).json({ status: false, message: error.message });
        }
        return next(error);
    }
};

const getDashboardReportDetails = async (req, res, next) => {
    try {
        const { metric } = req.query;
        const allowedMetrics = new Set(["activeVehicles", "expiredVehicles", "collectionsToday", "cashCollectedToday", "renewalsDueIn7Days"]);
        if (!allowedMetrics.has(metric)) {
            return res.status(400).json({ status: false, message: "Unsupported dashboard detail metric" });
        }
        const requestedBranchId = parseBranchId(req.query.branch_id);
        const scope = await resolveBranchScope(req, requestedBranchId);
        const result = await dashboardReportServices.getDashboardReportDetails({
            userId: req.user.user_id,
            metric,
            page: req.query.page,
            limit: req.query.limit,
            branchId: scope.branchId,
            branchIds: scope.branchIds,
        });
        return res.status(200).json({ status: true, message: "Dashboard detail data loaded", data: result });
    } catch (error) {
        logger.error(`{ Api:${req.url}, Error:${error.message}, stack:${error.stack} }`);
        if (error.statusCode) {
            return res.status(error.statusCode).json({ status: false, message: error.message });
        }
        return next(error);
    }
};

const searchDashboardLedgers = async (req, res, next) => {
    try {
        const search = String(req.query.search || "").trim();
        if (search.length > 100) return res.status(400).json({ status: false, message: "Ledger search is too long" });
        const requestedBranchId = parseBranchId(req.query.branch_id);
        const scope = await resolveBranchScope(req, requestedBranchId);
        const data = await dashboardReportServices.searchDashboardLedgers({
            userId: req.user.user_id,
            search,
            branchId: scope.branchId,
            branchIds: scope.branchIds,
        });
        return res.status(200).json({ status: true, message: "Ledger search completed", data });
    } catch (error) {
        logger.error(`{ Api:${req.url}, Error:${error.message}, stack:${error.stack} }`);
        if (error.statusCode) {
            return res.status(error.statusCode).json({ status: false, message: error.message });
        }
        return next(error);
    }
};

const getDashboardLedgerDetails = async (req, res, next) => {
    try {
        const { ledgerId, fromDateBs, toDateBs } = req.query;
        const datePattern = /^\d{4}-\d{2}-\d{2}$/;
        const calendar = new Nepali_Calendar();
        if (!/^\d+$/.test(String(ledgerId || ""))
            || !datePattern.test(fromDateBs || "")
            || !datePattern.test(toDateBs || "")
            || fromDateBs > toDateBs
            || !calendar.bsDateValidation(fromDateBs)
            || !calendar.bsDateValidation(toDateBs)) {
            return res.status(400).json({ status: false, message: "A ledger and valid Nepali date range are required" });
        }
        const requestedBranchId = parseBranchId(req.query.branch_id);
        const scope = await resolveBranchScope(req, requestedBranchId);
        const data = await dashboardReportServices.getDashboardLedgerDetails({
            userId: req.user.user_id,
            ledgerId,
            fromDate: calendar.BSToADConvert(fromDateBs),
            toDate: calendar.BSToADConvert(toDateBs),
            branchId: scope.branchId,
            branchIds: scope.branchIds,
        });
        if (!data.ledger) return res.status(404).json({ status: false, message: "Ledger not found in your assigned branches" });
        return res.status(200).json({ status: true, message: "Ledger transactions loaded", data });
    } catch (error) {
        logger.error(`{ Api:${req.url}, Error:${error.message}, stack:${error.stack} }`);
        if (error.statusCode) {
            return res.status(error.statusCode).json({ status: false, message: error.message });
        }
        return next(error);
    }
};

module.exports = { getDashboardReport, getDashboardReportDetails, searchDashboardLedgers, getDashboardLedgerDetails };
