const { config } = require("../config");
const { AppError, ServiceUnavailableError } = require("./error");

// GETs another service's /internal endpoint and returns the "data" field.
const internalGet = async (url) => {
  let response;
  let body;
  try {
    response = await fetch(url, {
      headers: { "x-internal-key": config.INTERNAL_API_KEY },
      signal: AbortSignal.timeout(5000),
    });
    body = await response.json();
  } catch (error) {
    throw new ServiceUnavailableError(`Upstream call failed: ${error.message}`);
  }
  // Pass the other service's 4xx (e.g. TRAIN_NOT_FOUND) through to our caller.
  if (response.status >= 400 && response.status < 500) {
    throw new AppError(body.message, response.status, body.error);
  }
  if (!response.ok) throw new ServiceUnavailableError();
  return body.data;
};

module.exports = { internalGet };
