// routes/billingTitleInfo.routes.js
const express = require("express");
const { individualLedgerReport, vehicleExpiryReport, dashboardReport } = require("../../controllers/report");
const auth = require("../../middlewares/auth");

const router = express.Router();

router
  .route("/getindividualledgerreport")
  .get(
    auth,
  // individualLedgerReportValidation,
    individualLedgerReport.getIndividualLedgerReport
  );

router
  .route("/getvehicleexpiryreport")
  .get(
    auth,
    vehicleExpiryReport.getVehicleExpiryReport
  );

router
  .route("/getdashboardreport")
  .get(
    auth,
    dashboardReport.getDashboardReport
  );

router
  .route("/getdashboarddetails")
  .get(auth, dashboardReport.getDashboardReportDetails);

router
  .route("/getdashboardledgers")
  .get(auth, dashboardReport.searchDashboardLedgers);

router
  .route("/getdashboardledgerdetails")
  .get(auth, dashboardReport.getDashboardLedgerDetails);

module.exports = router;
