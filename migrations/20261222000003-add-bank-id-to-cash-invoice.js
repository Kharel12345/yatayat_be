'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn('cash_invoice', 'bank_id', {
      type: Sequelize.INTEGER,
      allowNull: true,
      after: 'payment_method',
    });

    // Backfill existing online cash invoices from their debit accounting entry
    await queryInterface.sequelize.query(`
      UPDATE cash_invoice ci
      JOIN accounting_transaction_detail atd
        ON atd.table_id = ci.id
       AND atd.comes_from = 'CASH RECEIPT'
       AND atd.debit > 0
      SET ci.bank_id = atd.ledger_id
      WHERE ci.payment_method = 'online'
        AND ci.bank_id IS NULL
    `);
  },

  async down(queryInterface) {
    await queryInterface.removeColumn('cash_invoice', 'bank_id');
  },
};
