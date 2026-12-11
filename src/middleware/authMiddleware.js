
import jwt from "jsonwebtoken";
import pool from "../config/database.js";

const protect = async (req, res, next) => {
    try {
        const authHeader = req.headers.authorization;

        if (!authHeader || !authHeader.startsWith("Bearer ")) {
            return res.status(401).json({
                success: false,
                message: "Authentication required"
            });
        }

        const token = authHeader.split(" ")[1];

        const decoded = jwt.verify(
            token,
            process.env.JWT_SECRET
        );

        const [users] = await pool.execute(
            `SELECT
                u.id,
                u.full_name,
                u.username,
                u.email,
                u.mobile,
                u.is_active,
                r.role_name
             FROM users u
             INNER JOIN roles r ON r.id = u.role_id
             WHERE u.id = ?
             LIMIT 1`,
            [decoded.id]
        );

        if (!users.length || !users[0].is_active) {
            return res.status(401).json({
                success: false,
                message: "User account is inactive or unavailable"
            });
        }

        req.user = users[0];

        next();

    } catch (error) {
        if (
            error.name === "JsonWebTokenError" ||
            error.name === "TokenExpiredError"
        ) {
            return res.status(401).json({
                success: false,
                message: "Invalid or expired token"
            });
        }

        console.error("Authentication error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Authentication failed"
        });
    }
};

export default protect;
