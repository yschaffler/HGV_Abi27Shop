import { describe, expect, it } from 'vitest';
import { prisma } from '@/server/db';
import { listOrderedSizes, listOrders } from '@/server/admin/orders';
import { orderFilterSchema } from '@/lib/validation/admin';
import { createPaidOrder, createProductWithVariant } from './factories';

describe('Bestellübersicht nach Produkt filtern', () => {
  it('zeigt nur Bestellungen, die das Produkt enthalten', async () => {
    const { product: hoodie, variant: hoodieM } = await createProductWithVariant({ slug: 'hoodie-test' });
    const { variant: shirtM } = await createProductWithVariant({ slug: 'shirt-test' });

    const onlyHoodie = await createPaidOrder({ variantId: hoodieM.id, lastName: 'Hoodie' });
    const onlyShirt = await createPaidOrder({ variantId: shirtM.id, lastName: 'Shirt' });
    const both = await createPaidOrder({ variantId: shirtM.id, lastName: 'Beides' });
    await prisma.orderItem.create({
      data: {
        orderId: both.id,
        variantId: hoodieM.id,
        productName: 'Abipulli',
        variantLabel: 'Schwarz · M',
        unitPriceCents: 3990,
        quantity: 1,
        lineTotalCents: 3990,
      },
    });

    const result = await listOrders(orderFilterSchema.parse({ produkt: hoodie.id, zahlung: '', ausgabe: '' }));

    expect(result.total).toBe(2);
    expect(result.orders.map((order) => order.id).sort()).toEqual([onlyHoodie.id, both.id].sort());
    expect(result.orders.map((order) => order.id)).not.toContain(onlyShirt.id);
  });

  it('kombiniert Produkt und Suche', async () => {
    const { product: hoodie, variant } = await createProductWithVariant();
    await createPaidOrder({ variantId: variant.id, lastName: 'Adler' });
    await createPaidOrder({ variantId: variant.id, lastName: 'Berg' });

    const result = await listOrders(orderFilterSchema.parse({ produkt: hoodie.id, suche: 'Berg' }));
    expect(result.orders.map((order) => order.lastName)).toEqual(['Berg']);
  });

  it('filtert nach Größe – zusammen mit dem Produkt an derselben Position', async () => {
    const { product: hoodie, variant: hoodieM } = await createProductWithVariant({ size: 'M' });
    const hoodieL = await prisma.productVariant.create({
      data: { productId: hoodie.id, color: 'Schwarz', size: 'L', label: '', priceCents: 3990 },
    });
    const { variant: shirtL } = await createProductWithVariant({ size: 'L' });

    const hoodieInM = await createPaidOrder({ variantId: hoodieM.id, lastName: 'HoodieM' });
    await prisma.orderItem.updateMany({ where: { orderId: hoodieInM.id }, data: { size: 'M' } });
    const hoodieInL = await createPaidOrder({ variantId: hoodieL.id, lastName: 'HoodieL' });
    await prisma.orderItem.updateMany({ where: { orderId: hoodieInL.id }, data: { size: 'L' } });
    // Hoodie in M und Shirt in L – passt NICHT zu "Hoodie in L".
    const mixed = await createPaidOrder({ variantId: hoodieM.id, lastName: 'Gemischt' });
    await prisma.orderItem.updateMany({ where: { orderId: mixed.id }, data: { size: 'M' } });
    await prisma.orderItem.create({
      data: { orderId: mixed.id, variantId: shirtL.id, productName: 'Shirt', variantLabel: 'L', size: 'L', unitPriceCents: 2490, quantity: 1, lineTotalCents: 2490 },
    });

    const allL = await listOrders(orderFilterSchema.parse({ groesse: 'L' }));
    expect(allL.orders.map((order) => order.lastName).sort()).toEqual(['Gemischt', 'HoodieL']);

    const hoodieL_ = await listOrders(orderFilterSchema.parse({ groesse: 'L', produkt: hoodie.id }));
    expect(hoodieL_.orders.map((order) => order.lastName)).toEqual(['HoodieL']);

    expect(await listOrderedSizes()).toEqual(['M', 'L']);
  });
});
