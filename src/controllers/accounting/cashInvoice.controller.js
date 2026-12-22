const cashInvoiceService = require("../../services/accounting/cashInvoice.service");
const { SUCCESS_API_FETCH, DATA_SAVED } = require("../../helpers/response");
const logger = require("../../config/winstonLoggerConfig");
const { createCashReceiptSchema } = require("../../middlewares/validation/accounting/cash_invoice.validation");
const { ValidationError } = require("../../utils/error");
const { resolveBranchScope } = require("../../utils/branchScope");

const assertBranchAccess = (scope, record) => {
  if (scope.isAdmin) return;
  const recordBranchId = record?.branch_id ?? record;
  const id = Number(recordBranchId);
  if (scope.branchId && id === Number(scope.branchId)) return;
  if (Array.isArray(scope.branchIds) && scope.branchIds.includes(id)) return;
  const err = new Error("You do not have access to this record");
  err.statusCode = 403;
  throw err;
};

const createCashInvoice = async (req, res, next) => {
    try {
        const { error, value } = createCashReceiptSchema.validate(req.body);
        if (error) {
            throw new ValidationError(error.details[0].message);
        }
        const scope = await resolveBranchScope(req, value.branch_id);
        if (!scope.isAdmin) {
            value.branch_id = scope.branchId || (scope.branchIds && scope.branchIds[0]);
            if (!value.branch_id) throw Object.assign(new Error("Branch is required"), { statusCode: 400 });
        }
        const payload = {
            ...value,
            created_by: req.user.user_id,
        };

        const result = await cashInvoiceService.createCashInvoice(payload);

        res.status(201).json(
            {
                success: true,
                message: "Cash invoice created successfully",
                data: result
            }
        );
    } catch (error) {
        logger.error(
            `{ Api:${req.url}, Error:${error.message}, stack:${error.stack} }`
        );
        if (error.statusCode) return res.status(error.statusCode).json({ success: false, message: error.message });
        return next(error);
    }
};

const { listCashReceiptSchema } = require("../../middlewares/validation/accounting/cash_invoice.validation");

const getAllCashInvoices = async (req, res, next) => {
    try {
        const { error, value } = listCashReceiptSchema.validate(req.query);
        if (error) {
            throw new ValidationError(error.details[0].message);
        }
        const scope = await resolveBranchScope(req, value.branch_id);
        const filters = { ...value };
        if (!scope.isAdmin) {
            if (scope.branchId) {
                filters.branch_id = scope.branchId;
                delete filters.branch_ids;
            } else {
                delete filters.branch_id;
                filters.branch_ids = scope.branchIds;
            }
        }

        const result = await cashInvoiceService.getAllCashInvoices(filters);

        res.json(
            SUCCESS_API_FETCH(result, "Cash invoices fetched successfully")
        );
    } catch (error) {
        logger.error(
            `{ Api:${req.url}, Error:${error.message}, stack:${error.stack} }`
        );
        if (error.statusCode) return res.status(error.statusCode).json({ success: false, message: error.message });
        return next(error);
    }
};

const getCashInvoiceById = async (req, res, next) => {
    try {
        const { id } = req.params;

        if (!id || isNaN(parseInt(id))) {
            return res.status(400).json({
                success: false,
                message: "Valid cash invoice ID is required",
            });
        }

        const result = await cashInvoiceService.getCashInvoiceById(parseInt(id));
        const scope = await resolveBranchScope(req);
        assertBranchAccess(scope, result);

        res.json(
            SUCCESS_API_FETCH(result, "Cash invoice fetched successfully")
        );
    } catch (error) {
        logger.error(
            `{ Api:${req.url}, Error:${error.message}, stack:${error.stack} }`
        );
        if (error.statusCode) return res.status(error.statusCode).json({ success: false, message: error.message });
        return next(error);
    }
};

const { updateCashReceiptSchema } = require("../../middlewares/validation/accounting/cash_invoice.validation");

const updateCashInvoice = async (req, res, next) => {
    try {
        const { id } = req.params;

        if (!id || isNaN(parseInt(id))) {
            return res.status(400).json({
                success: false,
                message: "Valid cash invoice ID is required",
            });
        }

        const { error, value } = updateCashReceiptSchema.validate(req.body);
        if (error) {
            throw new ValidationError(error.details[0].message);
        }

        const existing = await cashInvoiceService.getCashInvoiceById(parseInt(id));
        const scope = await resolveBranchScope(req, value.branch_id);
        assertBranchAccess(scope, existing);
        if (!scope.isAdmin) value.branch_id = existing.branch_id;

        const result = await cashInvoiceService.updateCashInvoice(
            parseInt(id),
            value
        );

        res.json(
            SUCCESS_API_FETCH(result, "Cash invoice updated successfully")
        );
    } catch (error) {
        logger.error(
            `{ Api:${req.url}, Error:${error.message}, stack:${error.stack} }`
        );
        if (error.statusCode) return res.status(error.statusCode).json({ success: false, message: error.message });
        return next(error);
    }
};

const deleteCashInvoice = async (req, res, next) => {
    try {
        const { id } = req.params;

        if (!id || isNaN(parseInt(id))) {
            return res.status(400).json({
                success: false,
                message: "Valid cash invoice ID is required",
            });
        }

        const existing = await cashInvoiceService.getCashInvoiceById(parseInt(id));
        const scope = await resolveBranchScope(req);
        assertBranchAccess(scope, existing);

        const result = await cashInvoiceService.deleteCashInvoice(parseInt(id));

        res.json(
            SUCCESS_API_FETCH(result, "Cash invoice deleted successfully")
        );
    } catch (error) {
        logger.error(
            `{ Api:${req.url}, Error:${error.message}, stack:${error.stack} }`
        );
        if (error.statusCode) return res.status(error.statusCode).json({ success: false, message: error.message });
        return next(error);
    }
};

const getCashInvoicesByVehicle = async (req, res, next) => {
    try {
        const { vehicleId } = req.params;
        const scope = await resolveBranchScope(req, req.query.branch_id);
        const filters = {
            page: req.query.page || 1,
            limit: req.query.limit || 10,
        };
        if (!scope.isAdmin) {
            if (scope.branchId) filters.branch_id = scope.branchId;
            else filters.branch_ids = scope.branchIds;
        }

        if (!vehicleId || isNaN(parseInt(vehicleId))) {
            return res.status(400).json({
                success: false,
                message: "Valid vehicle ID is required",
            });
        }

        const result = await cashInvoiceService.getCashInvoicesByVehicle(
            parseInt(vehicleId),
            filters
        );

        res.json(
            SUCCESS_API_FETCH(result, "Vehicle cash invoices fetched successfully")
        );
    } catch (error) {
        logger.error(
            `{ Api:${req.url}, Error:${error.message}, stack:${error.stack} }`
        );
        if (error.statusCode) return res.status(error.statusCode).json({ success: false, message: error.message });
        return next(error);
    }
};

module.exports = {
    createCashInvoice,
    getAllCashInvoices,
    getCashInvoiceById,
    updateCashInvoice,
    deleteCashInvoice,
    getCashInvoicesByVehicle,
};