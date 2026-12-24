const { config } = require("../config");
const authService = require("../services/auth.service");
const tokenService = require("../services/token.service");
const { UnauthorizedError } = require("../utils/error");

const REFRESH_COOKIE = "refreshToken";
const cookieOptions = {
  httpOnly: true,
  secure: config.COOKIE_SECURE,
  sameSite: "strict",
  path: "/api/auth",
};

// The refresh token goes in an httpOnly cookie, the access token in the body.
const startSession = async (res, userId) => {
  const refreshToken = await tokenService.issueRefreshToken(userId);
  res.cookie(REFRESH_COOKIE, refreshToken, {
    ...cookieOptions,
    maxAge: config.REFRESH_TOKEN_TTL_SECONDS * 1000,
  });
  return {
    accessToken: tokenService.signAccessToken(userId),
    expiresIn: config.ACCESS_TOKEN_TTL_SECONDS,
  };
};

const register = async (req, res) => {
  const user = await authService.register(req.valid);
  res.status(201).json({ success: true, data: { user } });
};

const login = async (req, res) => {
  const user = await authService.login(req.valid);
  const session = await startSession(res, user.id);
  res.json({ success: true, data: { user, ...session } });
};

const refresh = async (req, res) => {
  const token = req.cookies[REFRESH_COOKIE];
  const userId = token && (await tokenService.consumeRefreshToken(token));
  if (!userId) {
    throw new UnauthorizedError("Please log in again", "REFRESH_TOKEN_INVALID");
  }
  res.json({ success: true, data: await startSession(res, userId) });
};

const logout = async (req, res) => {
  const token = req.cookies[REFRESH_COOKIE];
  if (token) await tokenService.consumeRefreshToken(token);
  res.clearCookie(REFRESH_COOKIE, cookieOptions);
  res.json({ success: true });
};

const me = async (req, res) => {
  res.json({ success: true, data: await authService.getUser(req.user.id) });
};

module.exports = { register, login, refresh, logout, me };
