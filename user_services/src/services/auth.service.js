const bcrypt = require("bcryptjs");
const prisma = require("../config/prisma");
const {
  ConflictError,
  NotFoundError,
  UnauthorizedError,
} = require("../utils/error");

const SALT_ROUNDS = 10;
// Compared against when the email is unknown, so response time does not reveal
// which emails are registered.
const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", SALT_ROUNDS);

const publicFields = { id: true, name: true, email: true, createdAt: true };

const register = async ({ name, email, password }) => {
  const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);
  try {
    return await prisma.user.create({
      data: { name, email, passwordHash },
      select: publicFields,
    });
  } catch (error) {
    if (error.code === "P2002") {
      throw new ConflictError("Email is already registered", "EMAIL_TAKEN");
    }
    throw error;
  }
};

const login = async ({ email, password }) => {
  const user = await prisma.user.findUnique({ where: { email } });
  const matches = await bcrypt.compare(
    password,
    user ? user.passwordHash : DUMMY_HASH,
  );
  if (!user || !matches) {
    throw new UnauthorizedError(
      "Incorrect email or password",
      "INVALID_CREDENTIALS",
    );
  }
  return { id: user.id, name: user.name, email: user.email };
};

const getUser = async (id) => {
  const user = await prisma.user.findUnique({
    where: { id },
    select: publicFields,
  });
  if (!user) throw new NotFoundError("User not found", "USER_NOT_FOUND");
  return user;
};

module.exports = { register, login, getUser };
