const asyncHandler = require('../../middlewares/asyncHandler')
const { authServices, jwtServices } = require('../../services/auth');
const { JWT_SECRET, JWT_EXPIRY, REFRESH_SECRET, REFRESH_EXPIRY, COOKIE_EXPIRY } = require('../../config/constant');
const CustomErrorHandler = require('../../utils/CustomErrorHandler');
const logger = require('../../config/winstonLoggerConfig');
const bcrypt = require("bcryptjs");

const login = asyncHandler(async (req, res, next) => {
    const { username, password, captchaResponse } = req.body

    const captchaVerification = await authServices.verifyCaptchaResponse(captchaResponse);
    if (!captchaVerification) {
        return CustomErrorHandler.inValidCaptchaResponse();
    }

    const responeData = await authServices.findUser(username);
 
    const user = responeData;
    const validatePassword = await authServices.validatePassword(password, user);

    if (!user || !validatePassword) {
        return res.status(400).json({
            message: "Invalid username or password"
        });
    }

    //generate access token and refresh token 
    const payload = { user_id: user.user_id, username, email: user.email };

    const access_token = jwtServices.generateToken(payload, JWT_SECRET, JWT_EXPIRY);
    const refresh_token = jwtServices.generateToken(payload, REFRESH_SECRET, REFRESH_EXPIRY);

    //save refresh token in the database
    await authServices.createRefreshToken(user.user_id, refresh_token);

    res.cookie('refresh_token', refresh_token, {
        httpOnly: true,
        secure: false,
        maxAge: COOKIE_EXPIRY,
    });

    res.cookie('access_token', access_token, {
        httpOnly: false,
        secure: false,
        maxAge: COOKIE_EXPIRY,
    });

    res.status(200).json({
        status: true,
        message: 'Logged in successfully!!!',
        data: {
            access_token,
            refresh_token,
            token_type: 'Bearer'
        }
    });
})

const logout = asyncHandler(async (req, res, next) => {

    const refreshToken = req.cookies.refresh_token || req.body?.refresh_token;
    if (refreshToken) {
        await authServices.logout(refreshToken);
    }

    //clear cookies from browser
    res.cookie('refresh_token', '', {
        httpOnly: true,
        secure: false,
        expires: new Date(0),
    });

    res.cookie('access_token', '', {
        httpOnly: false,
        secure: false,
        expires: new Date(0),
    });

    logger.info(`Username: ${req.user?.username} logged out successfully`);

    return res.status(200).json({
        status: true,
        message: 'Logged out successfully!!!'
    });
})

const refresh = asyncHandler(async (req, res, next) => {
    const { refresh_token } = req.body
    const result = await authServices.refresh(refresh_token)

    if (result instanceof Error) {
        return next(result)
    }

    // Keep web cookie flow working when refresh is called from browser clients.
    if (req.cookies?.refresh_token) {
        res.cookie('refresh_token', result.refresh_token, {
            httpOnly: true,
            secure: false,
            maxAge: COOKIE_EXPIRY,
        });

        res.cookie('access_token', result.access_token, {
            httpOnly: false,
            secure: false,
            maxAge: COOKIE_EXPIRY,
        });
    }

    return res.status(200).json({
        status: true,
        message: 'Token refreshed successfully',
        data: {
            access_token: result.access_token,
            refresh_token: result.refresh_token,
            token_type: 'Bearer'
        }
    })
})

const getUserDetails = asyncHandler(async (req, res, next) => {
    const result = await authServices.getUserDetails()
    return res.status(200).json(result)
})

const getUserDetailsById = asyncHandler(async (req, res, next) => {
    const user_id = req.user.user_id;

    const result = await authServices.getUserDetailsById(user_id)
    return res.status(200).json(result)
})

const getUserPermission = asyncHandler(async (req, res, next) => {
    const result = await authServices.getUserPermission(req.params.id);
    return res.status(200).json(result);
});

const getUserList = asyncHandler(async (req, res, next) => {
    const result = await authServices.getUserList();
    return res.status(200).json(result);
});

const updateUserPermission = asyncHandler(async (req, res, next) => {
    await authServices.updateUserPermission(req.params.id, req.body, req.user.user_id);
    return res.status(200).json({
        status: true,
        message: "User permission updated successfully"
    });
});

const changePassword = asyncHandler(async (req, res, next) => {
    const { oldPassword, newPassword } = req.body;

    const user = await authServices.findUserById(req.user.user_id);

    const validatePassword = await authServices.validatePassword(oldPassword, user?.dataValues);

    if (!user || !validatePassword) {
        return res.status(200).json({
            status: false,
            message: "Invalid old password"
        });
    }

    const hashedPassword = await bcrypt.hash(newPassword, 10);


    await authServices.changePassword(req.user.user_id, hashedPassword);
    return res.status(200).json({
        status: true,
        message: "Password changed successfully"
    });
});

module.exports = {
    login,
    logout,
    refresh,
    getUserDetails,
    getUserDetailsById,
    getUserPermission,
    getUserList,
    updateUserPermission,
    changePassword
}