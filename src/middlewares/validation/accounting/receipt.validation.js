const Joi = require("joi");

const createReceiptSchema = Joi.object({
  payer_name: Joi.string().max(255).allow("").optional().messages({
    "string.base": "Payer name must be a string",
    "string.max": "Payer name must not exceed 255 characters",
  }),
  payer_address: Joi.string().max(255).allow("").optional().messages({
    "string.base": "Payer address must be a string",
    "string.max": "Payer address must not exceed 255 characters",
  }),
  bill_title: Joi.string().max(255).required().messages({
    "string.base": "Bill title must be a string",
    "string.max": "Bill title must not exceed 255 characters",
    "any.required": "Bill title is required",
  }),
  vehicle_no: Joi.string().max(255).allow("").optional().messages({
    "string.base": "Vehicle number must be a string",
    "string.max": "Vehicle number must not exceed 255 characters",
  }),
  amount: Joi.number().positive().required().messages({
    "number.base": "Amount must be a number",
    "number.positive": "Amount must be a positive number",
    "any.required": "Amount is required",
  }),
  bill_date_bs: Joi.string().required().messages({
    "string.base": "Bill date (BS) must be a string",
    "any.required": "Bill date (BS) is required",
  }),
  payment_method: Joi.string().valid("cash", "online", "credit").required().messages({
    "string.base": "Payment method must be a string",
    "any.only": "Payment method must be cash, online or credit",
    "any.required": "Payment method is required",
  }),
  bank_id: Joi.when("payment_method", {
    is: "online",
    then: Joi.number().integer().positive().required().messages({
      "number.base": "Bank ID must be a number",
      "number.integer": "Bank ID must be an integer",
      "number.positive": "Bank ID must be a positive number",
      "any.required": "Bank ID is required for online payments",
    }),
    otherwise: Joi.forbidden(),
  }),
  remarks: Joi.string().max(500).optional().allow("", null),
  qrRemarks: Joi.string().max(500).allow("", null).optional(),
  branch_id: Joi.number().integer().positive().required().messages({
    "number.base": "Branch ID must be a number",
    "number.integer": "Branch ID must be an integer",
    "number.positive": "Branch ID must be a positive number",
    "any.required": "Branch ID is required",
  }),
  functional_year_id: Joi.number().integer().positive().required().messages({
    "number.base": "Functional Year ID must be a number",
    "number.integer": "Functional Year ID must be an integer",
    "number.positive": "Functional Year ID must be a positive number",
    "any.required": "Functional Year ID is required",
  }),
});

const listReceiptSchema = Joi.object({
  page: Joi.number().integer().positive().optional().default(1),
  limit: Joi.number().integer().positive().max(100).optional().default(10),
  search: Joi.string().allow("").optional().default(""),
  payment_method: Joi.string().valid("cash", "online", "credit").allow("").optional().default(""),
  status: Joi.number().valid(0, 1).optional().default(1),
  branch_id: Joi.number().integer().positive().optional(),
  functional_year_id: Joi.number().integer().positive().optional(),
  billing_title: Joi.string().allow("").optional(),
  fromDate: Joi.string().allow("").optional(),
  toDate: Joi.string().allow("").optional(),
});

const updateReceiptSchema = Joi.object({
  payer_name: Joi.string().max(255).allow("").optional().messages({
    "string.base": "Payer name must be a string",
    "string.max": "Payer name must not exceed 255 characters",
  }),
  payer_address: Joi.string().max(255).allow("").optional().messages({
    "string.base": "Payer address must be a string",
    "string.max": "Payer address must not exceed 255 characters",
  }),
  bill_title: Joi.string().max(255).optional().messages({
    "string.base": "Bill title must be a string",
    "string.max": "Bill title must not exceed 255 characters",
  }),
  vehicle_no: Joi.string().max(255).allow("").optional().messages({
    "string.base": "Vehicle number must be a string",
    "string.max": "Vehicle number must not exceed 255 characters",
  }),
  amount: Joi.number().positive().optional().messages({
    "number.base": "Amount must be a number",
    "number.positive": "Amount must be a positive number",
  }),
  bill_date_bs: Joi.string().optional().messages({
    "string.base": "Bill date (BS) must be a string",
  }),
  payment_method: Joi.string().valid("cash", "online", "credit").optional().messages({
    "string.base": "Payment method must be a string",
    "any.only": "Payment method must be cash, online or credit",
  }),
  bank_id: Joi.when("payment_method", {
    is: "online",
    then: Joi.number().integer().positive().required().messages({
      "number.base": "Bank ID must be a number",
      "number.integer": "Bank ID must be an integer",
      "number.positive": "Bank ID must be a positive number",
      "any.required": "Bank ID is required for online payments",
    }),
    otherwise: Joi.number().integer().positive().optional(),
  }),
  remarks: Joi.string().max(500).optional().allow("", null),
  qrRemarks: Joi.string().max(500).allow("", null).optional(),
  branch_id: Joi.number().integer().positive().optional().messages({
    "number.base": "Branch ID must be a number",
    "number.integer": "Branch ID must be an integer",
    "number.positive": "Branch ID must be a positive number",
  }),
  functional_year_id: Joi.number().integer().positive().optional().messages({
    "number.base": "Functional Year ID must be a number",
    "number.integer": "Functional Year ID must be an integer",
    "number.positive": "Functional Year ID must be a positive number",
  }),
  status: Joi.number().valid(0, 1).optional(),
}).min(1);

module.exports = {
  createReceiptSchema,
  listReceiptSchema,
  updateReceiptSchema,
};
