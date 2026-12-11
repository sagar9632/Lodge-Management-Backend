
import jwt from "jsonwebtoken";

const generateToken = (user) => {
    if (!process.env.JWT_SECRET) {
        throw new Error("JWT_SECRET is not configured");
    }

    return jwt.sign(
        {
            id: user.id,
            role: user.role_name
        },
        process.env.JWT_SECRET,
        {
            expiresIn: "8h"
        }
    );
};

export default generateToken;
