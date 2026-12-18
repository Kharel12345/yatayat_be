const User = require("../../models/user.model");
const UserBranchInfo = require("../../models/userbranch.model");

const isAdminUser = (user) =>
  user?.user_type === "admin" || Number(user?.user_id) === 1;

const getAssignedBranchIds = async (userId) => {
  if (!userId) return [];
  const rows = await UserBranchInfo.findAll({
    where: { user_id: userId, status: 1 },
    attributes: ["branch_id"],
  });
  return rows
    .map((r) => Number(r.branch_id))
    .filter((n) => Number.isFinite(n) && n > 0);
};

const getUserWithType = async (userId) => {
  if (!userId) return null;
  return await User.findOne({
    where: { user_id: userId },
    attributes: ["user_id", "user_type", "name", "username"],
  });
};

/**
 * Resolve effective branch scope for a request.
 * - Admin: can use requested branch_id (or none = all)
 * - Non-admin: restricted to assigned branches; requested branch_id must be assigned
 */
const resolveBranchScope = async (req, requestedBranchId) => {
  const baseUser = req.user || {};
  let userType = baseUser.user_type;
  if (!userType) {
    const dbUser = await getUserWithType(baseUser.user_id);
    userType = dbUser?.user_type;
  }
  const user = { ...baseUser, user_type: userType };
  const admin = isAdminUser(user);

  if (admin) {
    const branchId = requestedBranchId ? Number(requestedBranchId) : undefined;
    return { isAdmin: true, branchId, branchIds: undefined, user };
  }

  const branchIds = await getAssignedBranchIds(user.user_id);
  const requested = requestedBranchId ? Number(requestedBranchId) : undefined;

  if (requested) {
    if (branchIds.includes(requested)) {
      return { isAdmin: false, branchId: requested, branchIds, user };
    }
    const err = new Error("You do not have access to this branch");
    err.statusCode = 403;
    throw err;
  }

  if (branchIds.length === 1) {
    return { isAdmin: false, branchId: branchIds[0], branchIds, user };
  }

  if (branchIds.length === 0) {
    // Non-admin with no assigned branch: deny access to branch-scoped data.
    const err = new Error("No branch assigned to this user");
    err.statusCode = 403;
    throw err;
  }

  // multiple branches, none selected => restrict to all assigned
  return { isAdmin: false, branchId: undefined, branchIds, user };
};

module.exports = {
  isAdminUser,
  getAssignedBranchIds,
  resolveBranchScope,
};
