import { Router, type IRouter } from "express";

const router: IRouter = Router();

router.get("/health", (req, res) => {
  const port = process.env.API_PORT;
  res.json({ message: `Running healthy with version ${process.env.VERSION} and port ${port}` });
});

export default router;
