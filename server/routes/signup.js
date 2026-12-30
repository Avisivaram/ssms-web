import express from 'express';

const router = express.Router();

router.post('/api/signup', (req, res) => res.utils.forbidden());

export default router;
