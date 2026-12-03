import { describe, expect, it } from 'vitest';
import { prisma } from '@/server/db';
import { listOrders } from '@/server/admin/orders';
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
});
