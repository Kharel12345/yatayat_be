const { DataTypes } = require("sequelize");
const sequelize = require("../../config/database");
const User = require("../user.model");
const BranchInfo = require("../branch.model");

const Receipt = sequelize.define(
  "Receipt",
  {
    id: {
      type: DataTypes.INTEGER,
      primaryKey: true,
      autoIncrement: true,
      allowNull: false,
    },
    receipt_no: {
      type: DataTypes.STRING(255),
      allowNull: true,
    },
    bill_date: {
      type: DataTypes.DATE,
      allowNull: false,
      defaultValue: DataTypes.NOW,
    },
    bill_date_bs: {
      type: DataTypes.STRING(244),
      allowNull: false,
    },
    payer_name: {
      type: DataTypes.STRING(255),
      allowNull: true,
    },
    payer_address: {
      type: DataTypes.STRING(255),
      allowNull: true,
    },
    payment_method: {
      type: DataTypes.ENUM("cash", "online", "credit"),
      allowNull: false,
      defaultValue: "cash",
      validate: {
        isIn: {
          args: [["cash", "online", "credit"]],
          msg: "Payment method must be cash, online or credit",
        },
      },
    },
    bank_id: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },
    amount: {
      type: DataTypes.DECIMAL(10, 2),
      allowNull: false,
      validate: {
        isDecimal: { msg: "Amount must be a decimal number" },
        min: { args: [0], msg: "Amount cannot be negative" },
      },
    },
    bill_title: {
      type: DataTypes.STRING(255),
      allowNull: false,
      defaultValue: '',
    },
    vehicle_no: {
      type: DataTypes.STRING(255),
      allowNull: true,
    },
    remarks: {
      type: DataTypes.TEXT,
      allowNull: true,
    },
    qrRemarks: {
      type: DataTypes.TEXT,
      allowNull: true,
      field: "qr_remarks",
    },
    branch_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },
    functional_year_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },
    status: {
      type: DataTypes.TINYINT,
      defaultValue: 1,
    },
    created_by: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },
    created_at: {
      type: DataTypes.DATE,
      defaultValue: DataTypes.NOW,
    },
    updated_at: {
      type: DataTypes.DATE,
      defaultValue: DataTypes.NOW,
    },
  },
  {
    tableName: "receipt",
    timestamps: false,
    underscored: true,
  }
);

Receipt.belongsTo(User, {
  foreignKey: "created_by",
  targetKey: "user_id",
  as: "createdByUser",
});

Receipt.belongsTo(BranchInfo, {
  foreignKey: "branch_id",
  targetKey: "branch_id",
  as: "branchInfo",
});

module.exports = Receipt;
