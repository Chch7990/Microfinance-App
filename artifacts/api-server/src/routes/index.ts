import { Router, type IRouter } from "express";
import healthRouter from "./health";
import authRouter from "./auth";
import usersRouter from "./users";
import pdRouter from "./pd";
import lucRouter from "./luc";

const router: IRouter = Router();

router.use(healthRouter);
router.use(authRouter);
router.use(usersRouter);
router.use(pdRouter);
router.use(lucRouter);

export default router;
