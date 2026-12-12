import assert from 'node:assert/strict';
import { generateSku, isDuplicateSku } from '../src/utils/skuGenerator';

assert.equal(
  generateSku({ category: 'Bebidas', name: 'Refresco Gluk 2L', existingSkus: [] }),
  'BEB-GLU-2L-001'
);
assert.equal(
  generateSku({ category: 'Víveres', name: 'Arroz 1kg', existingSkus: [] }),
  'VIV-ARR-1KG-001'
);
assert.equal(
  generateSku({ category: 'Bebidas', name: 'Refresco Gluk 1,5 litros', existingSkus: ['BEB-GLU-1.5L-001'] }),
  'BEB-GLU-1.5L-002'
);
assert.equal(
  generateSku({ category: 'Lácteos', name: 'Leche Completa 500ml', existingSkus: [] }),
  'LAC-COM-500ML-001'
);
assert.equal(
  generateSku({ category: 'Bebidas', name: 'Refresco Gluk 2L', existingSkus: ['BEB-GLU-2L-001', 'BEB-GLU-2L-003'] }),
  'BEB-GLU-2L-004'
);
assert.equal(
  generateSku({ category: 'Bebidas', name: 'Jugo Natural medio litro', existingSkus: [] }),
  'BEB-NAT-500ML-001'
);
assert.equal(
  generateSku({ category: 'Bebidas', name: 'Jugo Natural 1/2 litro', existingSkus: [] }),
  'BEB-NAT-500ML-001'
);
assert.equal(
  generateSku({ category: 'Bebidas', name: 'Jugo Natural cuarto de litro', existingSkus: [] }),
  'BEB-NAT-250ML-001'
);
assert.equal(
  generateSku({ category: 'Víveres', name: 'Arroz Premium 1 kilo', existingSkus: [] }),
  'VIV-PRE-1KG-001'
);
assert.equal(
  generateSku({ category: 'Víveres', name: 'Arroz Premium 2 kilos', existingSkus: [] }),
  'VIV-PRE-2KG-001'
);
assert.equal(
  generateSku({ category: 'Víveres', name: 'Arroz Premium kilo y medio', existingSkus: [] }),
  'VIV-PRE-1.5KG-001'
);
assert.equal(
  generateSku({ category: 'Víveres', name: 'Café Molido 250 gramos', existingSkus: [] }),
  'VIV-MOL-250G-001'
);
assert.equal(
  generateSku({ category: 'Bebidas', name: 'Jugo Natural 500 cc', existingSkus: [] }),
  'BEB-NAT-500ML-001'
);
assert.equal(
  generateSku({ category: 'Charcutería', name: 'Queso Duro 2 libras', existingSkus: [] }),
  'CHA-DUR-2LB-001'
);
assert.equal(isDuplicateSku('beb-glu-2l-001', [{ id: '1', sku: 'BEB-GLU-2L-001' }]), true);
assert.equal(isDuplicateSku('BEB-GLU-2L-001', [{ id: '1', sku: 'BEB-GLU-2L-001' }], '1'), false);
console.log('SKU generator tests passed');
