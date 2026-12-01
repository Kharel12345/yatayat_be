const { JWT_SECRET, REFRESH_SECRET, JWT_EXPIRY, REFRESH_EXPIRY, COOKIE_EXPIRY } = require("../config/constant");
const { jwtServices, authServices } = require("../services/auth");
const CustomErrorHandler = require("../utils/CustomErrorHandler");

const getBearerToken = (req) => {
    const header = req.headers.authorization || req.headers.Authorization;
    if (typeof header !== "string") return null;
    const [scheme, token] = header.split(" ");
    if (scheme?.toLowerCase() !== "bearer" || !token) return null;
    return token.trim();
};

const clearAuthCookies = (res) => {
    res.cookie("refresh_token", "", {
        httpOnly: true,
        secure: false,
        expires: new Date(0),
    });

    res.cookie("access_token", "", {
        httpOnly: false,
        secure: false,
        expires: new Date(0),
    });
};

const setAuthCookies = (res, accessToken, refreshToken) => {
    res.cookie("refresh_token", refreshToken, {
        httpOnly: true,
        secure: false,
        maxAge: COOKIE_EXPIRY,
    });

    res.cookie("access_token", accessToken, {
        httpOnly: false,
        secure: false,
        maxAge: COOKIE_EXPIRY,
    });
};

const auth = async (req, res, next) => {
    const bearerToken = getBearerToken(req);
    const accessToken = req.cookies.access_token || bearerToken;
    const refreshToken = req.cookies.refresh_token;

    if (!accessToken) {
        clearAuthCookies(res);
        return next(CustomErrorHandler.unAuthorized());
    }

    try {
        const { user_id, username, name } = jwtServices.verify(accessToken, JWT_SECRET);
        req.user = { user_id, username, name };
        return next();
    } catch (error) {
        // Bearer-token clients should refresh explicitly via /api/auth/refresh.
        if (bearerToken && !req.cookies.access_token) {
            return next(CustomErrorHandler.unAuthorized());
        }

        if (!refreshToken) {
            clearAuthCookies(res);
            return next(CustomErrorHandler.unAuthorized());
        }

        try {
            const { user_id, username, name } = jwtServices.verify(refreshToken, REFRESH_SECRET);
            if (!user_id) return next(CustomErrorHandler.unAuthorized());

            const tokens = await authServices.refresh(refreshToken);
            if (!tokens?.access_token || !tokens?.refresh_token) {
                clearAuthCookies(res);
                return next(CustomErrorHandler.unAuthorized());
            }

            setAuthCookies(res, tokens.access_token, tokens.refresh_token);
            req.user = { user_id, username, name };
            return next();
        } catch (refreshError) {
            clearAuthCookies(res);
            return next(CustomErrorHandler.unAuthorized());
        }
    }
};

module.exports = auth;