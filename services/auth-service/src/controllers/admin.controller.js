import User from '../models/user.model.js';

export async function getAllUsers(req, res) {
  const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 20));

  const [users, totalUsers] = await Promise.all([
    User.find()
      .select('name email role createdAt')
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    User.countDocuments(),
  ]);

  return res.status(200).json({
    message: 'Users fetched successfully',
    totalUsers,
    page,
    limit,
    totalPages: Math.ceil(totalUsers / limit),
    users: users.map((user) => ({
      id: user._id.toString(),
      name: user.name,
      email: user.email,
      role: user.role,
      createdAt: user.createdAt,
    })),
  });
}
