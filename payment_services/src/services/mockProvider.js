const { setTimeout: sleep } = require("timers/promises");
const prisma = require("../config/prisma");

// Stand-in for a real payment provider in test mode. Like the real ones, it
// remembers each reference: repeating a charge returns the first result
// instead of taking the money again.
const charge = async ({ reference, amountPaise, cardToken }) => {
  await sleep(100); // network latency
  await prisma.providerCharge.createMany({
    data: [{ reference, amountPaise, succeeded: cardToken === "tok_success" }],
    skipDuplicates: true,
  });
  return prisma.providerCharge.findUnique({ where: { reference } });
};

const refund = (reference) =>
  prisma.providerCharge.updateMany({
    where: { reference, succeeded: true, refundedAt: null },
    data: { refundedAt: new Date() },
  });

module.exports = { charge, refund };
