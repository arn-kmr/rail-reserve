class AppError extends Error {
  constructor(message, statusCode, code) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    Error.captureStackTrace(this, this.constructor);
  }
}

class BadRequestError extends AppError {
  constructor(message = "Bad Request", code = "BAD_REQUEST") {
    super(message, 400, code);
  }
}

class UnauthorizedError extends AppError {
  constructor(message = "Unauthorized", code = "UNAUTHORIZED") {
    super(message, 401, code);
  }
}

class ForbiddenError extends AppError {
  constructor(message = "Forbidden", code = "FORBIDDEN") {
    super(message, 403, code);
  }
}

class NotFoundError extends AppError {
  constructor(message = "Not Found", code = "NOT_FOUND") {
    super(message, 404, code);
  }
}

class ConflictError extends AppError {
  constructor(message = "Conflict", code = "CONFLICT") {
    super(message, 409, code);
  }
}

class UnprocessableError extends AppError {
  constructor(message = "Unprocessable Entity", code = "UNPROCESSABLE_ENTITY") {
    super(message, 422, code);
  }
}

class ServiceUnavailableError extends AppError {
  constructor(
    message = "Service temporarily unavailable",
    code = "SERVICE_UNAVAILABLE",
  ) {
    super(message, 503, code);
  }
}

class InternalServerError extends AppError {
  constructor(
    message = "Internal Server Error",
    code = "INTERNAL_SERVER_ERROR",
  ) {
    super(message, 500, code);
  }
}

module.exports = {
  AppError,
  BadRequestError,
  UnauthorizedError,
  ForbiddenError,
  NotFoundError,
  ConflictError,
  UnprocessableError,
  ServiceUnavailableError,
  InternalServerError,
};
