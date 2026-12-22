'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.changeColumn('receipt', 'payment_method', {
      type: Sequelize.ENUM('cash', 'online', 'credit'),
      allowNull: false,
      defaultValue: 'cash',
    });
  },

  async down(queryInterface, Sequelize) {
    await queryInterface.sequelize.query(
      "UPDATE receipt SET payment_method = 'cash' WHERE payment_method = 'credit'"
    );
    await queryInterface.changeColumn('receipt', 'payment_method', {
      type: Sequelize.ENUM('cash', 'online'),
      allowNull: false,
      defaultValue: 'cash',
    });
  },
};
