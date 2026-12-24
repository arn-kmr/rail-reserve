const { createProxyMiddleware } = require("http-proxy-middleware");
const logger = require("./config/logger");

// Forwards requests under the given paths, unchanged, to one service.
const proxyTo = (target, paths) =>
  createProxyMiddleware({
    target,
    pathFilter: paths,
    xfwd: true,
    proxyTimeout: 20000,
    on: {
      error: (error, req, res) => {
        logger.error(`Proxy to ${target} failed: ${error.message}`);
        if (res.headersSent) return res.destroy();
        res.writeHead(502, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            success: false,
            error: "BAD_GATEWAY",
            message: "The service is not responding",
          }),
        );
      },
    },
  });

module.exports = { proxyTo };
