'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn('receipt', 'bank_id', {
      type: Sequelize.INTEGER,
      allowNull: true,
      after: 'payment_method',
    });
  },

  async down(queryInterface) {
    await queryInterface.removeColumn('receipt', 'bank_id');
  },
};
