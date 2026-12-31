'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn('receipt', 'qr_remarks', {
      type: Sequelize.TEXT,
      allowNull: true,
      after: 'remarks',
    });
  },

  async down(queryInterface) {
    await queryInterface.removeColumn('receipt', 'qr_remarks');
  },
};
