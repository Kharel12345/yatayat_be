'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn('cash_invoice', 'qr_remarks', {
      type: Sequelize.TEXT,
      allowNull: true,
      after: 'remarks',
    });
  },

  async down(queryInterface) {
    await queryInterface.removeColumn('cash_invoice', 'qr_remarks');
  },
};
