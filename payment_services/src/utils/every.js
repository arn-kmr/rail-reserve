const logger = require("../config/logger");

// Runs a job repeatedly. The next run is scheduled after the current one ends,
// so runs never overlap.
const every = (ms, name, job) => {
  const run = async () => {
    try {
      await job();
    } catch (error) {
      logger.error(`${name} failed: ${error.message}`);
    }
    setTimeout(run, ms).unref();
  };
  run();
};

module.exports = { every };
