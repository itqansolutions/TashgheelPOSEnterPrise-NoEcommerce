const express = require('express');
const router = express.Router();
const auth = require('../middleware/auth');
const prisma = require('../prisma');

// ================= SUSPENDED INVOICES =================

// Split the stored items back into real items + the cart discount object the POS expects.
function unpackSuspended(rec) {
    if (!rec || !Array.isArray(rec.items)) return rec;
    const meta = rec.items.find(i => i && i.__cartDiscount);
    const items = rec.items.filter(i => !(i && i.__cartDiscount));
    return { ...rec, items, discount: meta ? meta.__cartDiscount : null };
}

// @route   POST /api/suspended-invoices
// @desc    Create a suspended invoice
router.post('/', auth, async (req, res) => {
    try {
        const { storeId, cashier, customerId, items, discount, salesman, notes } = req.body;

        if (!storeId || !cashier || !items || !Array.isArray(items) || items.length === 0) {
            return res.status(400).json({ msg: 'storeId, cashier, and items are required' });
        }

        // The POS sends the cart discount as an object ({type, value}) but the column is a Float.
        // Store the numeric value in the column and keep the full object alongside the items.
        let discountNumber = 0;
        let storedItems = items;
        if (discount && typeof discount === 'object' && (!discount.type || !(Number(discount.value) > 0))) {
            discountNumber = 0; // empty discount object from the POS: nothing to store
        } else if (discount && typeof discount === 'object') {
            discountNumber = Number(discount.value) || 0;
            storedItems = [...items, { __cartDiscount: { type: discount.type, value: Number(discount.value) || 0 } }];
        } else if (discount) {
            discountNumber = Number(discount) || 0;
        }

        const record = await prisma.suspendedInvoice.create({
            data: {
                tenantId: req.tenantId,
                storeId,
                cashier,
                customerId: customerId || null,
                items: storedItems,
                discount: discountNumber,
                salesman: salesman || null,
                notes: notes || null,
                createdAt: new Date()
            }
        });

        res.json(unpackSuspended(record));
    } catch (err) {
        console.error('Suspend invoice failed:', err.message);
        res.status(500).json({ msg: 'Server Error' });
    }
});

// @route   GET /api/suspended-invoices
// @desc    Get all suspended invoices (admins/managers see all; cashiers see own)
router.get('/', auth, async (req, res) => {
    try {
        const isPrivileged = req.user.role === 'admin' || req.user.role === 'manager';

        const where = {
            tenantId: req.tenantId,
            ...(!isPrivileged && { cashier: req.user.username })
        };

        const records = await prisma.suspendedInvoice.findMany({
            where,
            orderBy: { createdAt: 'desc' }
        });

        res.json(records.map(unpackSuspended));
    } catch (err) {
        console.error(err.message);
        res.status(500).send('Server Error');
    }
});

// @route   GET /api/suspended-invoices/:id
// @desc    Get one suspended invoice (must belong to tenant)
router.get('/:id', auth, async (req, res) => {
    try {
        const record = await prisma.suspendedInvoice.findFirst({
            where: { id: req.params.id, tenantId: req.tenantId }
        });
        if (!record) return res.status(404).json({ msg: 'Suspended invoice not found' });

        res.json(unpackSuspended(record));
    } catch (err) {
        console.error(err.message);
        res.status(500).send('Server Error');
    }
});

// @route   DELETE /api/suspended-invoices/:id
// @desc    Delete a suspended invoice (must belong to tenant)
router.delete('/:id', auth, async (req, res) => {
    try {
        const record = await prisma.suspendedInvoice.findFirst({
            where: { id: req.params.id, tenantId: req.tenantId }
        });
        if (!record) return res.status(404).json({ msg: 'Suspended invoice not found' });

        await prisma.suspendedInvoice.delete({ where: { id: req.params.id } });
        res.json({ msg: 'Suspended invoice deleted' });
    } catch (err) {
        console.error(err.message);
        res.status(500).send('Server Error');
    }
});

module.exports = router;
