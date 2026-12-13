import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  ArrowRight,
  Building2,
  Calculator,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ImagePlus,
  Lock,
  PackagePlus,
  Pencil,
  Plus,
  Save,
  Search,
  Trash2,
  Warehouse,
  X,
  RotateCw,
} from 'lucide-react';
import type {
  Branch,
  Cashier,
  CurrencyMode,
  Expense,
  ExpenseType,
  Product,
  Sale,
  StockTransfer,
  SupplierQuote,
} from '../types/pos';
import { BulkPricingCalculator } from './BulkPricingCalculator';
import {
  compressProductImage,
  formatImageSize,
  getSafeProductImageUrl,
  uploadProductImage,
  type CompressedProductImage,
} from '../services/productImage';
import { InventoryValuationPanel } from './InventoryValuationPanel';
import { ProductImageBox } from './ProductImageBox';
import { generateSku, isDuplicateSku } from '../utils/skuGenerator';
import { findDuplicateSkuGroups } from '../utils/productDuplicates';

const round2 = (value: number): number => Math.round((value + Number.EPSILON) * 100) / 100;

const formatUsd = (amount: number): string =>
  `$${amount.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

const formatVes = (amount: number): string =>
  `Bs ${amount.toLocaleString('es-VE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

const CUSTOM_CATEGORIES_STORAGE_KEY = 'pos_262_custom_categories';

const mergeSortedCategories = (categories: string[]): string[] => {
  const seen = new Map<string, string>();
  categories.forEach((raw) => {
    const cleaned = raw.trim();
    if (!cleaned) return;
    const key = cleaned.toLowerCase();
    if (!seen.has(key)) {
      seen.set(key, cleaned);
    }
  });
  return Array.from(seen.values()).sort((a, b) =>
    a.localeCompare(b, 'es', { sensitivity: 'base' })
  );
};

const PRODUCT_UNIT_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'und', label: 'Unidad (und)' },
  { value: 'kg', label: 'Kilogramo (kg)' },
  { value: 'g', label: 'Gramo (g)' },
  { value: 'caja', label: 'Caja' },
  { value: 'bulto', label: 'Bulto' },
  { value: 'paquete', label: 'Paquete' },
  { value: 'lt', label: 'Litro (lt)' },
  { value: 'ml', label: 'Mililitro (ml)' },
];

interface InventoryManagerProps {
  branches: Branch[];
  activeBranchId: string;
  products: Product[];
  transfers: StockTransfer[];
  sales?: Sale[];
  activeCashier: Cashier;
  cloudUserId?: string | null;
  exchangeRate: number;
  canEditInventory?: boolean;
  isBranchLocked?: boolean;
  onLoadStock: (params: {
    branchId: string;
    productId: string;
    quantity: number;
    notes?: string;
  }) => Promise<void>;
  onTransferStock: (params: {
    fromBranchId: string;
    toBranchId: string;
    productId: string;
    quantity: number;
    notes?: string;
  }) => Promise<void>;
  onCreateProduct: (params: {
    name: string;
    sku: string;
    barcode?: string;
    category: string;
    unit: string;
    minStock: number;
    costUsd: number;
    priceUsd: number;
    taxExempt: boolean;
    imageUrl?: string;
    stockByBranch: Record<string, number>;
  }) => Promise<void>;
  onUpdateProduct: (product: Product) => Promise<void>;
  onDeleteProduct: (productId: string) => Promise<void>;
  onOpenBranchSettings?: () => void;
  supplierQuotes?: SupplierQuote[];
  expenses?: Expense[];
  currency?: CurrencyMode;
  onUpdateProductPricing?: (productId: string, costUsd: number, priceUsd: number) => Promise<void>;
  onAddSupplierQuote?: (params: {
    supplierName: string;
    supplierPhone?: string;
    productId: string;
    bulkCostUsd: number;
    unitsPerBulk: number;
    notes?: string;
  }) => Promise<void>;
  onDeleteSupplierQuote?: (quoteId: string) => Promise<void>;
  onAddExpense?: (params: {
    branchId: string;
    type: ExpenseType;
    category: string;
    description: string;
    amountUsd: number;
    expenseDate: string;
    notes?: string;
  }) => Promise<void>;
  onUpdateExpense?: (params: {
    id: string;
    branchId: string;
    type: ExpenseType;
    category: string;
    description: string;
    amountUsd: number;
    expenseDate: string;
  }) => Promise<void>;
  onDeleteExpense?: (expenseId: string) => Promise<void>;
}

interface ProductFormState {
  id: string | null;
  name: string;
  sku: string;
  barcode: string;
  category: string;
  unit: string;
  minStock: string;
  costUsd: string;
  priceUsd: string;
  taxExempt: boolean;
  imageUrl: string;
  stockByBranch: Record<string, string>;
}

export const InventoryManager: React.FC<InventoryManagerProps> = ({
  branches,
  activeBranchId,
  products,
  transfers,
  sales = [],
  activeCashier,
  cloudUserId = null,
  exchangeRate,
  canEditInventory = true,
  isBranchLocked = false,
  onLoadStock,
  onTransferStock,
  onCreateProduct,
  onUpdateProduct,
  onDeleteProduct,
  onOpenBranchSettings,
  supplierQuotes,
  expenses,
  currency,
  onUpdateProductPricing,
  onAddSupplierQuote,
  onDeleteSupplierQuote,
  onAddExpense,
  onUpdateExpense,
  onDeleteExpense,
}) => {
  const [calculatorModalOpen, setCalculatorModalOpen] = useState<boolean>(false);
  const loadSectionRef = useRef<HTMLElement | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const operationalBranches = useMemo(() => {
    const active = branches.filter((b) => b.isActive);
    const pool = active.length > 0 ? active : branches;
    if (isBranchLocked) {
      const assigned = pool.filter((b) => b.id === activeBranchId);
      return assigned.length > 0 ? assigned : pool.slice(0, 1);
    }
    return pool;
  }, [branches, isBranchLocked, activeBranchId]);

  const visibleBranches = useMemo(() => {
    if (!isBranchLocked) return branches;
    const assigned = branches.filter((b) => b.id === activeBranchId);
    return assigned.length > 0 ? assigned : branches.slice(0, 1);
  }, [branches, isBranchLocked, activeBranchId]);

  const visibleTransfers = useMemo(() => {
    if (!isBranchLocked) return transfers;
    return transfers.filter(
      (t) => t.toBranchId === activeBranchId || t.fromBranchId === activeBranchId
    );
  }, [transfers, isBranchLocked, activeBranchId]);

  const [loadBranchId, setLoadBranchId] = useState<string>(activeBranchId);
  const [loadProductId, setLoadProductId] = useState<string>(products[0]?.id || '');
  const [loadQtyInput, setLoadQtyInput] = useState<string>('10');
  const [loadNotes, setLoadNotes] = useState<string>('');
  const [loadFeedback, setLoadFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );

  const [fromBranchId, setFromBranchId] = useState<string>(activeBranchId);
  const [toBranchId, setToBranchId] = useState<string>(
    operationalBranches.find((b) => b.id !== activeBranchId)?.id || operationalBranches[0]?.id || ''
  );
  const [transferProductId, setTransferProductId] = useState<string>(products[0]?.id || '');
  const [transferQtyInput, setTransferQtyInput] = useState<string>('5');
  const [transferNotes, setTransferNotes] = useState<string>('');
  const [transferFeedback, setTransferFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  const [inventorySearch, setInventorySearch] = useState<string>('');
  const [catalogFeedback, setCatalogFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);
  const [confirmDeleteProductId, setConfirmDeleteProductId] = useState<string | null>(null);
  const [savingProduct, setSavingProduct] = useState<boolean>(false);
  const [compressingPhoto, setCompressingPhoto] = useState<boolean>(false);
  const [uploadingPhoto, setUploadingPhoto] = useState<boolean>(false);
  const [stagedImage, setStagedImage] = useState<CompressedProductImage | null>(null);
  const [stagedPreviewUrl, setStagedPreviewUrl] = useState<string | null>(null);
  const [loadStockModalOpen, setLoadStockModalOpen] = useState<boolean>(false);
  const [transferStockModalOpen, setTransferStockModalOpen] = useState<boolean>(false);
  const [quickStockProduct, setQuickStockProduct] = useState<Product | null>(null);
  const [quickStockQty, setQuickStockQty] = useState<string>('');
  const [quickStockCost, setQuickStockCost] = useState<string>('');
  const [quickStockNotes, setQuickStockNotes] = useState<string>('');
  const [quickStockFeedback, setQuickStockFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [submittingQuickStock, setSubmittingQuickStock] = useState<boolean>(false);
  const [showEditDeleteConfirm, setShowEditDeleteConfirm] = useState<boolean>(false);

  // Create / Edit product modal state
  const [productModalOpen, setProductModalOpen] = useState<boolean>(false);
  const [productFormError, setProductFormError] = useState<string>('');
  const [productForm, setProductForm] = useState<ProductFormState>({
    id: null,
    name: '',
    sku: '',
    barcode: '',
    category: 'Víveres',
    unit: 'und',
    minStock: '5',
    costUsd: '0.00',
    priceUsd: '0.00',
    taxExempt: false,
    imageUrl: '',
    stockByBranch: {},
  });

  const revokeStagedPreview = (url: string | null) => {
    if (url && url.startsWith('blob:')) {
      URL.revokeObjectURL(url);
    }
  };

  useEffect(() => {
    return () => {
      revokeStagedPreview(stagedPreviewUrl);
    };
  }, [stagedPreviewUrl]);

  useEffect(() => {
    if (isBranchLocked) {
      setLoadBranchId(activeBranchId);
      setFromBranchId(activeBranchId);
      return;
    }
    if (!operationalBranches.some((b) => b.id === loadBranchId)) {
      setLoadBranchId(operationalBranches[0]?.id || '');
    }
    if (!operationalBranches.some((b) => b.id === fromBranchId)) {
      setFromBranchId(operationalBranches[0]?.id || '');
    }
    if (!operationalBranches.some((b) => b.id === toBranchId)) {
      const alt = operationalBranches.find((b) => b.id !== fromBranchId) || operationalBranches[0];
      setToBranchId(alt?.id || '');
    }
  }, [operationalBranches, loadBranchId, fromBranchId, toBranchId, isBranchLocked, activeBranchId]);

  useEffect(() => {
    if (products.length > 0) {
      if (!products.some((p) => p.id === loadProductId)) {
        setLoadProductId(products[0].id);
      }
      if (!products.some((p) => p.id === transferProductId)) {
        setTransferProductId(products[0].id);
      }
    } else {
      setLoadProductId('');
      setTransferProductId('');
    }
  }, [products, loadProductId, transferProductId]);

  const [customCategories, setCustomCategories] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(CUSTOM_CATEGORIES_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed)
        ? parsed.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
        : [];
    } catch {
      return [];
    }
  });
  const [categoryDropdownOpen, setCategoryDropdownOpen] = useState<boolean>(false);
  const [categoryFilterActive, setCategoryFilterActive] = useState<boolean>(false);
  const categoryBoxRef = useRef<HTMLDivElement | null>(null);
  const categoryInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(CUSTOM_CATEGORIES_STORAGE_KEY, JSON.stringify(customCategories));
    } catch {
      // Ignore storage errors
    }
  }, [customCategories]);

  const existingCategories = useMemo(() => {
    const merged = mergeSortedCategories([
      ...products.map((p) => p.category),
      ...customCategories,
    ]);
    return merged.length > 0
      ? merged
      : ['Bebidas', 'General', 'Limpieza', 'Snacks', 'Víveres'];
  }, [products, customCategories]);

  const registerCategory = (rawCategory: string) => {
    const cleaned = rawCategory.trim();
    if (!cleaned) return;
    setCustomCategories((prev) => {
      const lower = cleaned.toLowerCase();
      const existsInProducts = products.some((p) => p.category.trim().toLowerCase() === lower);
      const existsInCustom = prev.some((c) => c.trim().toLowerCase() === lower);
      if (existsInProducts || existsInCustom) return prev;
      return [...prev, cleaned];
    });
  };

  useEffect(() => {
    if (!categoryDropdownOpen) return;
    const handleOutsideMouseDown = (event: MouseEvent) => {
      if (categoryBoxRef.current && !categoryBoxRef.current.contains(event.target as Node)) {
        if (categoryFilterActive && productForm.category.trim()) {
          registerCategory(productForm.category);
        }
        setCategoryDropdownOpen(false);
        setCategoryFilterActive(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideMouseDown);
    return () => document.removeEventListener('mousedown', handleOutsideMouseDown);
  }, [categoryDropdownOpen, categoryFilterActive, productForm.category, products]);

  const selectedTransferProduct = useMemo(
    () => products.find((p) => p.id === transferProductId) || products[0],
    [products, transferProductId]
  );

  const availableInSource = selectedTransferProduct
    ? selectedTransferProduct.stockByBranch[fromBranchId] ?? 0
    : 0;

  const filteredProducts = useMemo(() => {
    const q = inventorySearch.trim().toLowerCase();
    if (!q) return products;
    return products.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        (p.barcode && p.barcode.toLowerCase().includes(q))
    );
  }, [products, inventorySearch]);

  const resetStagedPhoto = () => {
    revokeStagedPreview(stagedPreviewUrl);
    setStagedPreviewUrl(null);
    setStagedImage(null);
    setCompressingPhoto(false);
    setUploadingPhoto(false);
    if (photoInputRef.current) {
      photoInputRef.current.value = '';
    }
    if (cameraInputRef.current) {
      cameraInputRef.current.value = '';
    }
  };

  const closeProductModal = () => {
    resetStagedPhoto();
    setCategoryDropdownOpen(false);
    setCategoryFilterActive(false);
    setProductModalOpen(false);
  };

  const handleSelectProductPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setProductFormError('');
    setCompressingPhoto(true);
    try {
      const compressed = await compressProductImage(file, {
        maxDimension: 600,
        quality: 0.78,
      });
      const previewUrl = URL.createObjectURL(compressed.blob);
      revokeStagedPreview(stagedPreviewUrl);
      setStagedImage(compressed);
      setStagedPreviewUrl(previewUrl);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'No se pudo procesar la foto seleccionada.';
      setProductFormError(message);
    } finally {
      setCompressingPhoto(false);
    }
  };

  const handleRotateProductPhoto = async () => {
    const activePreview = stagedPreviewUrl || getSafeProductImageUrl(productForm.imageUrl);
    if (!activePreview) return;

    setCompressingPhoto(true);
    setProductFormError('');
    try {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      await new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = reject;
        img.src = activePreview;
      });

      const canvas = document.createElement('canvas');
      canvas.width = img.height;
      canvas.height = img.width;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('No se pudo inicializar el contexto del canvas.');

      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.rotate((90 * Math.PI) / 180);
      ctx.drawImage(img, -img.width / 2, -img.height / 2);

      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((b) => {
          if (b) resolve(b);
          else reject(new Error('No se pudo rotar la imagen.'));
        }, 'image/jpeg', 0.82);
      });

      const file = new File([blob], 'rotated_product.jpg', { type: 'image/jpeg' });
      const compressed = await compressProductImage(file, {
        maxDimension: 600,
        quality: 0.78,
      });
      const previewUrl = URL.createObjectURL(compressed.blob);
      revokeStagedPreview(stagedPreviewUrl);
      setStagedImage(compressed);
      setStagedPreviewUrl(previewUrl);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'No se pudo girar la imagen.';
      setProductFormError(message);
    } finally {
      setCompressingPhoto(false);
    }
  };

  const handleClearProductPhoto = () => {
    resetStagedPhoto();
    setProductForm((prev) => ({ ...prev, imageUrl: '' }));
  };

  const openCreateProductModal = () => {
    if (!canEditInventory) return;
    resetStagedPhoto();
    const initialStocks: Record<string, string> = {};
    visibleBranches.forEach((b) => {
      initialStocks[b.id] = '0';
    });
    setProductForm({
      id: null,
      name: '',
      sku: '',
      barcode: '',
      category: existingCategories[0] || 'General',
      unit: 'und',
      minStock: '5',
      costUsd: '1.00',
      priceUsd: '1.50',
      taxExempt: false,
      imageUrl: '',
      stockByBranch: initialStocks,
    });
    setProductFormError('');
    setCategoryDropdownOpen(false);
    setCategoryFilterActive(false);
    setProductModalOpen(true);
  };

  const openQuickStockModal = (product: Product) => {
    if (!canEditInventory) return;
    setQuickStockProduct(product);
    setQuickStockQty('');
    setQuickStockCost(product.costUsd.toFixed(2));
    setQuickStockNotes('');
    setQuickStockFeedback(null);
  };

  const handleQuickStockSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickStockProduct || !canEditInventory) return;
    const addedQty = parseFloat(quickStockQty.replace(',', '.'));
    if (!Number.isFinite(addedQty) || addedQty <= 0) {
      setQuickStockFeedback({ type: 'err', text: 'Ingresa una cantidad válida mayor a 0.' });
      return;
    }
    const newCost = parseFloat(quickStockCost.replace(',', '.'));
    const targetBranchId = isBranchLocked ? activeBranchId : (activeBranchId || branches[0]?.id);

    try {
      setSubmittingQuickStock(true);
      await onLoadStock({
        branchId: targetBranchId,
        productId: quickStockProduct.id,
        quantity: addedQty,
        notes: quickStockNotes.trim() || 'Carga rápida de stock',
      });

      if (Number.isFinite(newCost) && newCost >= 0 && newCost !== quickStockProduct.costUsd) {
        await onUpdateProduct({
          ...quickStockProduct,
          costUsd: round2(newCost),
          updatedAt: new Date().toISOString(),
          syncStatus: 'pending',
        });
      }

      setQuickStockFeedback({ type: 'ok', text: 'Stock actualizado exitosamente.' });
      setTimeout(() => {
        setQuickStockProduct(null);
      }, 700);
    } catch (err: any) {
      setQuickStockFeedback({ type: 'err', text: err?.message || 'Error al actualizar stock.' });
    } finally {
      setSubmittingQuickStock(false);
    }
  };

  const openEditProductModal = (product: Product) => {
    if (!canEditInventory) return;
    resetStagedPhoto();
    setShowEditDeleteConfirm(false);
    const stocks: Record<string, string> = {};
    visibleBranches.forEach((b) => {
      stocks[b.id] = String(product.stockByBranch[b.id] ?? 0);
    });
    setProductForm({
      id: product.id,
      name: product.name,
      sku: product.sku,
      barcode: product.barcode || '',
      category: product.category,
      unit: product.unit || 'und',
      minStock: String(product.minStock),
      costUsd: product.costUsd.toFixed(2),
      priceUsd: product.priceUsd.toFixed(2),
      taxExempt: Boolean(product.taxExempt),
      imageUrl: product.imageUrl || product.image_url || '',
      stockByBranch: stocks,
    });
    setProductFormError('');
    setCategoryDropdownOpen(false);
    setCategoryFilterActive(false);
    setProductModalOpen(true);
  };

  const handleSaveProductForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEditInventory) return;
    setProductFormError('');
    setCatalogFeedback(null);

    const trimmedName = productForm.name.trim();
    // Al editar, SKU vacío queda vacío. Solo al crear se autogenera si
    // quedó vacío; el botón Generar SKU sigue disponible siempre.
    const trimmedSku =
      productForm.sku.trim().toUpperCase() ||
      (productForm.id
        ? ''
        : generateSku({
            category: productForm.category,
            name: trimmedName,
            existingSkus: products.map((product) => product.sku),
          }));
    const trimmedCategory = productForm.category.trim() || 'General';
    registerCategory(trimmedCategory);
    const trimmedUnit = productForm.unit.trim() || 'und';
    const parsedMinStock = Math.max(0, parseInt(productForm.minStock, 10) || 0);
    const parsedCost = parseFloat(productForm.costUsd.replace(',', '.'));
    const parsedPrice = parseFloat(productForm.priceUsd.replace(',', '.'));

    if (!trimmedName) {
      setProductFormError('El nombre del producto es obligatorio.');
      return;
    }
    if (isDuplicateSku(trimmedSku, products, productForm.id)) {
      setProductFormError(`El código SKU ${trimmedSku} ya existe en otro producto.`);
      return;
    }
    if (!Number.isFinite(parsedCost) || parsedCost < 0) {
      setProductFormError('Ingresa un costo en USD válido (0 o mayor).');
      return;
    }
    if (!Number.isFinite(parsedPrice) || parsedPrice <= 0) {
      setProductFormError('Ingresa un precio de venta en USD mayor a 0.');
      return;
    }

    const parsedStockByBranch: Record<string, number> = {};
    for (const branch of visibleBranches) {
      const rawVal = productForm.stockByBranch[branch.id] ?? '0';
      const qty = parseFloat(rawVal.replace(',', '.'));
      if (!Number.isFinite(qty) || qty < 0) {
        setProductFormError(`Stock inválido para ${branch.name}. Debe ser 0 o mayor.`);
        return;
      }
      parsedStockByBranch[branch.id] = qty;
    }

    setSavingProduct(true);
    try {
      let resolvedImageUrl: string | undefined =
        getSafeProductImageUrl(productForm.imageUrl) ?? undefined;

      if (stagedImage) {
        setUploadingPhoto(true);
        try {
          resolvedImageUrl = await uploadProductImage(stagedImage, {
            userId: cloudUserId,
            skuOrId: trimmedSku || productForm.id || trimmedName,
          });
        } catch (err) {
          const message =
            err instanceof Error
              ? err.message
              : 'No se pudo subir la foto del producto. Intenta nuevamente o quita la foto.';
          setProductFormError(message);
          return;
        } finally {
          setUploadingPhoto(false);
        }
      }

      if (productForm.id) {
        const original = products.find((p) => p.id === productForm.id);
        if (!original) return;
        await onUpdateProduct({
          ...original,
          name: trimmedName,
          sku: trimmedSku,
          barcode: productForm.barcode.trim() || undefined,
          category: trimmedCategory,
          unit: trimmedUnit,
          minStock: parsedMinStock,
          costUsd: round2(parsedCost),
          priceUsd: round2(parsedPrice),
          taxExempt: productForm.taxExempt,
          imageUrl: resolvedImageUrl,
          image_url: resolvedImageUrl,
          stockByBranch: {
            ...original.stockByBranch,
            ...parsedStockByBranch,
          },
        });
        setCatalogFeedback({
          type: 'ok',
          text: `Producto "${trimmedName}" y sus existencias actualizados correctamente.`,
        });
      } else {
        await onCreateProduct({
          name: trimmedName,
          sku: trimmedSku,
          barcode: productForm.barcode.trim() || undefined,
          category: trimmedCategory,
          unit: trimmedUnit,
          minStock: parsedMinStock,
          costUsd: round2(parsedCost),
          priceUsd: round2(parsedPrice),
          taxExempt: productForm.taxExempt,
          imageUrl: resolvedImageUrl,
          stockByBranch: parsedStockByBranch,
        });
        setCatalogFeedback({
          type: 'ok',
          text: `Producto "${trimmedName}" creado y guardado en inventario.`,
        });
      }
      closeProductModal();
    } finally {
      setSavingProduct(false);
    }
  };

  const handleConfirmDeleteProduct = async (product: Product) => {
    if (!canEditInventory) return;
    await onDeleteProduct(product.id);
    setConfirmDeleteProductId(null);
    setCatalogFeedback({
      type: 'ok',
      text: `Producto "${product.name}" eliminado del catálogo.`,
    });
  };

  const handleLoadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEditInventory) return;
    setLoadFeedback(null);

    const targetBranchId = isBranchLocked ? activeBranchId : loadBranchId;
    const qty = parseFloat(loadQtyInput.replace(',', '.'));
    if (!loadProductId || !targetBranchId || !Number.isFinite(qty) || qty <= 0) {
      setLoadFeedback({ type: 'err', text: 'Ingresa una cantidad mayor a 0.' });
      return;
    }

    await onLoadStock({
      branchId: targetBranchId,
      productId: loadProductId,
      quantity: qty,
      notes: loadNotes.trim() || undefined,
    });

    const branchName = branches.find((b) => b.id === targetBranchId)?.name ?? '';
    const productName = products.find((p) => p.id === loadProductId)?.name ?? '';
    setLoadNotes('');
    setLoadFeedback({
      type: 'ok',
      text: `Se cargaron +${qty} de "${productName}" en ${branchName}.`,
    });
  };

  const handleTransferSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEditInventory || isBranchLocked) return;
    setTransferFeedback(null);

    const qty = parseFloat(transferQtyInput.replace(',', '.'));
    if (fromBranchId === toBranchId) {
      setTransferFeedback({
        type: 'err',
        text: 'La sucursal de origen y la sucursal de destino deben ser diferentes.',
      });
      return;
    }
    if (!transferProductId || !Number.isFinite(qty) || qty <= 0) {
      setTransferFeedback({ type: 'err', text: 'Ingresa una cantidad mayor a 0.' });
      return;
    }
    if (qty > availableInSource) {
      setTransferFeedback({
        type: 'err',
        text: `Stock insuficiente en la sucursal de origen (disponible: ${availableInSource} und).`,
      });
      return;
    }

    await onTransferStock({
      fromBranchId,
      toBranchId,
      productId: transferProductId,
      quantity: qty,
      notes: transferNotes.trim() || undefined,
    });

    const fromName = branches.find((b) => b.id === fromBranchId)?.name ?? '';
    const toName = branches.find((b) => b.id === toBranchId)?.name ?? '';
    const productName = selectedTransferProduct?.name ?? '';
    setTransferNotes('');
    setTransferFeedback({
      type: 'ok',
      text: `Traslado registrado: ${qty} und de "${productName}" (${fromName} → ${toName}).`,
    });
  };

  const previewPriceUsd = parseFloat(productForm.priceUsd.replace(',', '.'));
  const previewPriceVes =
    Number.isFinite(previewPriceUsd) && previewPriceUsd > 0
      ? round2(previewPriceUsd * exchangeRate)
      : 0;

  const [stockMovementMenuOpen, setStockMovementMenuOpen] = useState<boolean>(false);

  const handleQuickRestock = (productId: string, branchId: string, suggestedQty: number) => {
    if (!canEditInventory) return;
    if (!isBranchLocked && branchId) {
      setLoadBranchId(branchId);
    }
    setLoadProductId(productId);
    setLoadQtyInput(String(Math.max(1, suggestedQty)));
    setLoadFeedback(null);
    loadSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  return (
    <div className="mx-auto max-w-6xl space-y-5 p-4 lg:p-5">
      {!canEditInventory && (
        <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-600">
          <Lock className="h-4 w-4 shrink-0 text-slate-400" />
          <span>
            <strong className="text-slate-900">Modo solo lectura:</strong> puedes consultar las existencias de tu sucursal, pero no modificar cantidades, precios ni eliminar productos.
          </span>
        </div>
      )}

      <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 space-y-3.5">
        {findDuplicateSkuGroups(products).length > 0 && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900">
            ⚠ SKU duplicado en {findDuplicateSkuGroups(products).length} grupo(s):{' '}
            {findDuplicateSkuGroups(products)
              .slice(0, 6)
              .map((group) => `${group.sku} (${group.products.length})`)
              .join(' · ')}
            . Son registros distintos con el mismo SKU; revisa cuál es el real antes de vender o editar precios.
          </div>
        )}
        <div className="flex flex-col gap-3 border-b border-slate-200 pb-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-center gap-2">
            <Warehouse className="h-4 w-4 text-slate-700" />
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Catálogo y existencias por sucursal ({products.length})
              </h2>
              <p className="text-xs text-slate-500">
                Crea productos nuevos o edita directamente precio, costo y stock por tienda sin duplicados
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-full sm:w-56">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                placeholder="Filtrar producto o SKU..."
                value={inventorySearch}
                onChange={(e) => setInventorySearch(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-2.5 text-xs text-slate-900 focus:border-[#76B900] focus:bg-white focus:outline-none"
              />
            </div>

            {canEditInventory && (
              <div className="flex flex-wrap items-center justify-center gap-1.5 sm:gap-2">
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setStockMovementMenuOpen((prev) => !prev)}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] sm:text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <ArrowLeftRight className="h-3 w-3 sm:h-3.5 sm:w-3.5 text-slate-500" />
                    Movimientos
                    <ChevronDown
                      className={`h-2.5 w-2.5 transition-transform ${stockMovementMenuOpen ? 'rotate-180' : ''}`}
                    />
                  </button>

                  {stockMovementMenuOpen && (
                    <div className="absolute right-0 top-full z-35 mt-1.5 w-56 rounded-xl border border-slate-200 bg-white p-1 shadow-xl">
                      <button
                        type="button"
                        onClick={() => {
                          setStockMovementMenuOpen(false);
                          setLoadFeedback(null);
                          setLoadStockModalOpen(true);
                        }}
                        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-semibold text-slate-800 hover:bg-slate-50 transition-colors cursor-pointer"
                      >
                        <PackagePlus className="h-4 w-4 text-[#76B900]" />
                        Cargar stock a sucursal
                      </button>
                      {!isBranchLocked && (
                        <button
                          type="button"
                          onClick={() => {
                            setStockMovementMenuOpen(false);
                            setTransferFeedback(null);
                            setTransferStockModalOpen(true);
                          }}
                          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-semibold text-slate-800 hover:bg-slate-50 transition-colors cursor-pointer"
                        >
                          <ArrowLeftRight className="h-4 w-4 text-slate-700" />
                          Traslado entre sucursales
                        </button>
                      )}
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => setCalculatorModalOpen(true)}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] sm:text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Calculator className="h-3 w-3 sm:h-3.5 sm:w-3.5 text-[#76B900]" />
                  Calculadora
                </button>

                <button
                  type="button"
                  onClick={openCreateProductModal}
                  className="inline-flex items-center gap-1 rounded-md bg-[#84CC16] px-2.5 py-1 text-[11px] sm:text-xs font-bold text-slate-950 hover:bg-[#76B900] transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Plus className="h-3 w-3 sm:h-3.5 sm:w-3.5" />
                  Nuevo producto
                </button>
              </div>
            )}
          </div>
        </div>

        {catalogFeedback && (
          <p
            className={`flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium ${
              catalogFeedback.type === 'ok'
                ? 'border-[#84CC16]/40 bg-[#F7FEE7] text-[#3F6212]'
                : 'border-red-200 bg-red-50 text-red-700'
            }`}
          >
            {catalogFeedback.type === 'ok' && (
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#76B900]" />
            )}
            {catalogFeedback.text}
          </p>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2 pr-4 font-semibold">Producto</th>
                <th className="py-2 px-3 font-semibold text-right whitespace-nowrap">Precio / Costo</th>
                {visibleBranches.map((branch) => (
                  <th
                    key={branch.id}
                    className="py-2 px-3 font-semibold text-right whitespace-nowrap"
                  >
                    <span>{branch.name}</span>
                    {!branch.isActive && (
                      <span className="ml-1 text-[10px] font-normal text-slate-400">(Inactiva)</span>
                    )}
                  </th>
                ))}
                {!isBranchLocked && (
                  <th className="py-2 px-3 font-semibold text-right whitespace-nowrap">Total red</th>
                )}
                {canEditInventory && (
                  <th className="py-2 pl-3 font-semibold text-right whitespace-nowrap">Acciones</th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredProducts.map((product) => {
                const totalNetwork = visibleBranches.reduce(
                  (sum, b) => sum + (product.stockByBranch[b.id] ?? 0),
                  0
                );
                const isConfirmingDelete = confirmDeleteProductId === product.id;

                return (
                  <tr key={product.id} className="hover:bg-slate-50/70">
                    <td className="py-2 pr-4">
                      <p className="font-semibold text-slate-900">{product.name}</p>
                      <p className="text-[11px] text-slate-500">
                        <span className="font-mono">{product.sku}</span> · {product.category} · Mín:{' '}
                        {product.minStock} {product.unit}
                      </p>
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                      <p className="font-bold text-slate-900">{formatUsd(product.priceUsd)}</p>
                      <p className="text-[11px] text-slate-500">
                        Costo {formatUsd(product.costUsd)}
                      </p>
                    </td>
                    {visibleBranches.map((branch) => {
                      const qty = product.stockByBranch[branch.id] ?? 0;
                      const isZero = qty <= 0;
                      const isLow = qty > 0 && qty <= product.minStock;
                      return (
                        <td
                          key={branch.id}
                          className={`py-2 px-3 text-right font-mono font-semibold tabular-nums ${
                            !branch.isActive
                              ? 'text-slate-400'
                              : isZero
                              ? 'text-red-600'
                              : isLow
                              ? 'text-amber-700'
                              : 'text-slate-800'
                          }`}
                        >
                          {qty}
                        </td>
                      );
                    })}
                    {!isBranchLocked && (
                      <td className="py-2 px-3 text-right font-mono font-bold tabular-nums text-slate-900">
                        {totalNetwork}
                      </td>
                    )}
                    {canEditInventory && (
                      <td className="py-2 pl-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openQuickStockModal(product)}
                            className="inline-flex items-center gap-1 rounded-md border border-[#84CC16]/50 bg-[#F7FEE7] px-2 py-1 text-[11px] font-bold text-[#3F6212] hover:bg-[#EEFCD3] cursor-pointer shadow-2xs"
                          >
                            <Plus className="h-3 w-3" />
                            + Stock
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditProductModal(product)}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:border-[#76B900] hover:text-slate-900 cursor-pointer"
                          >
                            <Pencil className="h-3 w-3" />
                            Editar
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
              {filteredProducts.length === 0 && (
                <tr>
                  <td
                    colSpan={visibleBranches.length + (isBranchLocked ? 2 : 3) + (canEditInventory ? 1 : 0)}
                    className="py-6 text-center text-xs text-slate-500"
                  >
                    No se encontraron productos con ese filtro.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 space-y-3.5">
        <div className="border-b border-slate-200 pb-3">
          <h2 className="text-sm font-bold text-slate-900">
            Historial de cargas y traslados ({visibleTransfers.length})
          </h2>
          <p className="text-xs text-slate-500">
            Registro auditable almacenado en IndexedDB con estado de sincronización
          </p>
        </div>

        {visibleTransfers.length === 0 ? (
          <p className="py-6 text-center text-xs text-slate-500">
            Aún no se han registrado cargas de inventario ni traslados entre sucursales.
          </p>
        ) : (
          <div className="divide-y divide-slate-100">
            {visibleTransfers.map((movement) => (
              <div
                key={movement.id}
                className="flex flex-col gap-1.5 py-2.5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-900">
                    {movement.type === 'load' ? 'Carga de stock' : 'Traslado'}:{' '}
                    <span className="font-mono text-[#558B00] tabular-nums">
                      +{movement.quantity} und
                    </span>{' '}
                    · {movement.productName}
                  </p>
                  <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                    {movement.type === 'transfer' ? (
                      <>
                        <span className="font-medium text-slate-700">
                          {movement.fromBranchName}
                        </span>
                        <ArrowRight className="h-3 w-3 text-slate-400" />
                        <span className="font-medium text-slate-700">{movement.toBranchName}</span>
                      </>
                    ) : (
                      <span className="font-medium text-slate-700">
                        Destino: {movement.toBranchName}
                      </span>
                    )}
                    <span aria-hidden="true">·</span>
                    <span>{movement.cashierName}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      {new Date(movement.createdAt).toLocaleString('es-VE', {
                        dateStyle: 'short',
                        timeStyle: 'short',
                      })}
                    </span>
                  </p>
                  {movement.notes && (
                    <p className="mt-0.5 text-[11px] text-slate-600">Nota: {movement.notes}</p>
                  )}
                </div>

                <span
                  className={`text-xs font-semibold whitespace-nowrap shrink-0 ${
                    movement.syncStatus === 'synced' ? 'text-[#558B00]' : 'text-amber-700'
                  }`}
                >
                  {movement.syncStatus === 'synced' ? 'Sincronizado' : 'Pendiente offline'}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      {productModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-3 sm:p-4">
          <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white">
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  {productForm.id ? 'Editar producto y existencias' : 'Nuevo producto en inventario'}
                </h3>
                <p className="text-xs text-slate-500">
                  Los cambios actualizan IndexedDB y se sincronizan automáticamente con Supabase
                </p>
              </div>
              <button
                type="button"
                onClick={closeProductModal}
                aria-label="Cerrar editor de producto"
                className="rounded-md p-1 text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              onSubmit={handleSaveProductForm}
              className="flex-1 overflow-y-auto p-4 space-y-4"
            >
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700">
                    Nombre del producto *
                  </label>
                  <input
                    type="text"
                    required
                    value={productForm.name}
                    onChange={(e) => setProductForm({ ...productForm, name: e.target.value })}
                    placeholder="Ej: Harina de Maíz Precocida 1 kg"
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 focus:border-[#76B900] focus:bg-white focus:outline-none"
                  />
                </div>

                <div className="sm:col-span-2">
                  {(() => {
                    const activePreview =
                      stagedPreviewUrl || getSafeProductImageUrl(productForm.imageUrl);
                    return (
                      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50/70 p-2.5">
                        <div className="flex min-w-0 items-center gap-2.5">
                          <ProductImageBox
                            src={activePreview}
                            name={productForm.name}
                            alt="Vista previa del producto"
                            allowBlobPreview={Boolean(stagedPreviewUrl)}
                            className="h-12 w-12 shrink-0 rounded-lg bg-slate-50"
                          />
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-slate-800">
                              Foto del producto (opcional)
                            </p>
                            <p className="truncate text-[11px] text-slate-500">
                              {compressingPhoto
                                ? 'Optimizando imagen...'
                                : stagedImage
                                ? `Lista · ${stagedImage.width}×${stagedImage.height}px · ${formatImageSize(
                                    stagedImage.sizeBytes
                                  )} (${stagedImage.extension.toUpperCase()})`
                                : activePreview
                                ? 'Foto guardada en la nube'
                                : 'Se comprime automáticamente (máx. 600px)'}
                            </p>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          <input
                            ref={cameraInputRef}
                            type="file"
                            accept="image/*"
                            capture="environment"
                            onChange={(e) => void handleSelectProductPhoto(e)}
                            className="hidden"
                          />
                          <input
                            ref={photoInputRef}
                            type="file"
                            accept="image/*"
                            onChange={(e) => void handleSelectProductPhoto(e)}
                            className="hidden"
                          />
                          <button
                            type="button"
                            disabled={compressingPhoto || savingProduct}
                            onClick={() => cameraInputRef.current?.click()}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:border-[#76B900] hover:text-slate-900 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                          >
                            <Camera className="h-3.5 w-3.5 text-[#558B00]" />
                            Abrir cámara
                          </button>
                          <button
                            type="button"
                            disabled={compressingPhoto || savingProduct}
                            onClick={() => photoInputRef.current?.click()}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:border-[#76B900] hover:text-slate-900 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                          >
                            <ImagePlus className="h-3.5 w-3.5 text-slate-500" />
                            {activePreview ? 'Galería' : 'Elegir archivo'}
                          </button>
                          {activePreview && (
                            <>
                              <button
                                type="button"
                                disabled={compressingPhoto || savingProduct}
                                onClick={() => void handleRotateProductPhoto()}
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:border-[#76B900] hover:text-slate-900 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                                title="Girar 90° en sentido horario"
                              >
                                <RotateCw className="h-3.5 w-3.5 text-[#558B00]" />
                                Girar 90°
                              </button>
                              <button
                                type="button"
                                disabled={compressingPhoto || savingProduct}
                                onClick={handleClearProductPhoto}
                                aria-label="Quitar foto del producto"
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-semibold text-slate-600 hover:border-red-200 hover:bg-red-50 hover:text-red-600 disabled:opacity-50 transition-colors cursor-pointer"
                              >
                                <X className="h-3.5 w-3.5" />
                                Quitar
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })()}
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Código de barras (opcional)
                  </label>
                  <input
                    type="text"
                    value={productForm.barcode}
                    onChange={(e) => setProductForm({ ...productForm, barcode: e.target.value })}
                    placeholder="759100..."
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 font-mono text-xs text-slate-900 focus:border-[#76B900] focus:bg-white focus:outline-none"
                  />
                </div>

                <div
                  ref={categoryBoxRef}
                  className="relative"
                  onBlur={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                      if (categoryFilterActive && productForm.category.trim()) {
                        registerCategory(productForm.category);
                      }
                      setCategoryDropdownOpen(false);
                      setCategoryFilterActive(false);
                    }
                  }}
                >
                  <label
                    htmlFor="inventory-product-category"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    Categoría *
                  </label>
                  <div className="relative mt-1">
                    <input
                      ref={categoryInputRef}
                      id="inventory-product-category"
                      type="text"
                      required
                      autoComplete="off"
                      role="combobox"
                      aria-expanded={categoryDropdownOpen}
                      aria-controls="inventory-product-category-listbox"
                      aria-autocomplete="list"
                      value={productForm.category}
                      onFocus={() => {
                        setCategoryFilterActive(false);
                        setCategoryDropdownOpen(true);
                      }}
                      onClick={() => {
                        if (!categoryDropdownOpen) {
                          setCategoryFilterActive(false);
                          setCategoryDropdownOpen(true);
                        }
                      }}
                      onChange={(e) => {
                        const nextVal = e.target.value;
                        setProductForm((prev) => ({ ...prev, category: nextVal }));
                        setCategoryFilterActive(true);
                        setCategoryDropdownOpen(true);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'ArrowDown') {
                          e.preventDefault();
                          setCategoryFilterActive(false);
                          setCategoryDropdownOpen(true);
                        } else if (e.key === 'Escape' && categoryDropdownOpen) {
                          e.preventDefault();
                          e.stopPropagation();
                          setCategoryDropdownOpen(false);
                          setCategoryFilterActive(false);
                        } else if (e.key === 'Enter' && categoryDropdownOpen) {
                          e.preventDefault();
                          const typed = productForm.category.trim();
                          if (typed) {
                            const exact = existingCategories.find(
                              (c) => c.toLowerCase() === typed.toLowerCase()
                            );
                            const chosen = exact || typed;
                            registerCategory(chosen);
                            setProductForm((prev) => ({ ...prev, category: chosen }));
                          }
                          setCategoryDropdownOpen(false);
                          setCategoryFilterActive(false);
                        }
                      }}
                      placeholder="Víveres, Bebidas..."
                      className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-3 pr-8 text-xs text-slate-900 focus:border-[#76B900] focus:bg-white focus:outline-none"
                    />
                    <button
                      type="button"
                      tabIndex={-1}
                      aria-label="Mostrar categorías"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        if (categoryDropdownOpen) {
                          if (categoryFilterActive && productForm.category.trim()) {
                            registerCategory(productForm.category);
                          }
                          setCategoryDropdownOpen(false);
                          setCategoryFilterActive(false);
                        } else {
                          if (productForm.category.trim()) {
                            registerCategory(productForm.category);
                          }
                          setCategoryFilterActive(false);
                          setCategoryDropdownOpen(true);
                          categoryInputRef.current?.focus();
                        }
                      }}
                      className="absolute inset-y-0 right-0 flex items-center px-2 text-slate-500 hover:text-slate-900 cursor-pointer"
                    >
                      <ChevronDown
                        className={`h-3.5 w-3.5 transition-transform ${
                          categoryDropdownOpen ? 'rotate-180' : ''
                        }`}
                      />
                    </button>
                  </div>

                  {categoryDropdownOpen && (
                    <div
                      id="inventory-product-category-listbox"
                      role="listbox"
                      className="absolute left-0 right-0 top-full z-30 mt-1 max-h-48 overflow-y-auto rounded-lg border border-slate-200 bg-white p-1 shadow-lg"
                    >
                      {(() => {
                        const trimmedInput = productForm.category.trim();
                        const query = categoryFilterActive ? trimmedInput.toLowerCase() : '';
                        const matchingCategories = query
                          ? existingCategories.filter((cat) =>
                              cat.toLowerCase().includes(query)
                            )
                          : existingCategories;
                        const hasExactMatch =
                          trimmedInput.length > 0 &&
                          existingCategories.some(
                            (cat) => cat.toLowerCase() === trimmedInput.toLowerCase()
                          );

                        return (
                          <>
                            {trimmedInput.length > 0 && !hasExactMatch && (
                              <button
                                type="button"
                                role="option"
                                aria-selected={false}
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={() => {
                                  registerCategory(trimmedInput);
                                  setProductForm((prev) => ({ ...prev, category: trimmedInput }));
                                  setCategoryDropdownOpen(false);
                                  setCategoryFilterActive(false);
                                }}
                                className="flex w-full items-center justify-between gap-2 rounded-md bg-[#F7FEE7] px-2.5 py-1.5 text-left text-xs font-semibold text-[#3F6212] hover:bg-[#ECFCCB] transition-colors cursor-pointer"
                              >
                                <span className="truncate">
                                  Agregar «{trimmedInput}»
                                </span>
                                <span className="inline-flex shrink-0 items-center gap-0.5 text-[11px] font-bold text-[#558B00]">
                                  <Plus className="h-3 w-3" />
                                  Nueva
                                </span>
                              </button>
                            )}

                            {matchingCategories.length > 0 ? (
                              matchingCategories.map((cat) => {
                                const isSelected =
                                  trimmedInput.toLowerCase() === cat.toLowerCase();
                                return (
                                  <button
                                    key={cat}
                                    type="button"
                                    role="option"
                                    aria-selected={isSelected}
                                    onMouseDown={(e) => e.preventDefault()}
                                    onClick={() => {
                                      setProductForm((prev) => ({ ...prev, category: cat }));
                                      setCategoryDropdownOpen(false);
                                      setCategoryFilterActive(false);
                                    }}
                                    className={`flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors cursor-pointer ${
                                      isSelected
                                        ? 'bg-slate-100 font-semibold text-slate-900'
                                        : 'text-slate-700 hover:bg-slate-50 hover:text-slate-900'
                                    }`}
                                  >
                                    <span className="truncate">{cat}</span>
                                    {isSelected && (
                                      <Check className="h-3.5 w-3.5 shrink-0 text-[#558B00]" />
                                    )}
                                  </button>
                                );
                              })
                            ) : (
                              trimmedInput.length === 0 && (
                                <p className="px-2.5 py-2 text-xs text-slate-500">
                                  Escribe para crear una categoría.
                                </p>
                              )
                            )}
                          </>
                        );
                      })()}
                    </div>
                  )}
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700">
                    Código SKU (opcional)
                  </label>
                  <div className="mt-1 flex gap-2">
                    <input
                      type="text"
                      value={productForm.sku}
                      onChange={(e) =>
                        setProductForm({ ...productForm, sku: e.target.value.toUpperCase() })
                      }
                      placeholder="Ej: BEB-GLU-2L-001"
                      className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 font-mono text-xs font-bold uppercase text-slate-900 focus:border-[#76B900] focus:bg-white focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (
                          productForm.sku.trim() &&
                          !window.confirm(
                            `¿Reemplazar el SKU actual ${productForm.sku.trim().toUpperCase()} por uno generado?`
                          )
                        ) {
                          return;
                        }
                        setProductForm((prev) => ({
                          ...prev,
                          sku: generateSku({
                            category: prev.category,
                            name: prev.name,
                            existingSkus: products.map((product) => product.sku),
                            excludeSku: prev.id
                              ? products.find((product) => product.id === prev.id)?.sku
                              : undefined,
                          }),
                        }));
                      }}
                      className="shrink-0 rounded-lg bg-[#76B900] px-3 py-1.5 text-xs font-extrabold text-[#101a05] hover:bg-[#84CC16] cursor-pointer"
                    >
                      Generar SKU
                    </button>
                  </div>
                  {isDuplicateSku(productForm.sku, products, productForm.id) ? (
                    <p className="mt-1 text-[11px] font-bold text-red-600">
                      Este SKU ya existe en otro producto.
                    </p>
                  ) : (
                    <p className="mt-1 text-[11px] text-slate-500">
                      {productForm.id
                        ? 'Si lo dejas vacío, quedará sin SKU.'
                        : 'Si lo dejas vacío, se genera automáticamente al crear.'}
                    </p>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label
                      htmlFor="inventory-product-unit"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      Unidad
                    </label>
                    <select
                      id="inventory-product-unit"
                      value={productForm.unit.trim() || 'und'}
                      onChange={(e) => setProductForm({ ...productForm, unit: e.target.value })}
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-[#76B900] focus:outline-none"
                    >
                      {PRODUCT_UNIT_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                      {productForm.unit.trim() &&
                        !PRODUCT_UNIT_OPTIONS.some(
                          (opt) => opt.value === productForm.unit.trim()
                        ) && (
                          <option value={productForm.unit.trim()}>
                            {productForm.unit.trim()}
                          </option>
                        )}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700">Stock mínimo</label>
                    <input
                      type="number"
                      min="0"
                      step="1"
                      value={productForm.minStock}
                      onChange={(e) => setProductForm({ ...productForm, minStock: e.target.value })}
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-xs tabular-nums text-slate-900 focus:border-[#76B900] focus:bg-white focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Costo unitario (USD $) *
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    value={productForm.costUsd}
                    onChange={(e) => setProductForm({ ...productForm, costUsd: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 font-mono text-xs font-bold tabular-nums text-slate-900 focus:border-[#76B900] focus:bg-white focus:outline-none"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between">
                    <label className="block text-xs font-semibold text-slate-700">
                      Precio venta (USD $) *
                    </label>
                    <span className="font-mono text-[11px] font-semibold tabular-nums text-[#558B00]">
                      {formatVes(previewPriceVes)}
                    </span>
                  </div>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={productForm.priceUsd}
                    onChange={(e) => setProductForm({ ...productForm, priceUsd: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 font-mono text-xs font-bold tabular-nums text-slate-900 focus:border-[#76B900] focus:bg-white focus:outline-none"
                  />
                </div>
              </div>

              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={productForm.taxExempt}
                  onChange={(e) => setProductForm({ ...productForm, taxExempt: e.target.checked })}
                  className="h-3.5 w-3.5 rounded border-slate-300 accent-[#76B900]"
                />
                Producto exento de IVA (16%)
              </label>

              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
                <div>
                  <p className="text-xs font-bold text-slate-900">
                    Existencias directas por sucursal
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Ajusta directamente la cantidad real disponible en cada tienda
                  </p>
                </div>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  {visibleBranches.map((branch) => (
                    <div key={branch.id}>
                      <label className="block truncate text-[11px] font-semibold text-slate-700">
                        {branch.name} ({branch.code})
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="any"
                        required
                        value={productForm.stockByBranch[branch.id] ?? '0'}
                        onChange={(e) =>
                          setProductForm({
                            ...productForm,
                            stockByBranch: {
                              ...productForm.stockByBranch,
                              [branch.id]: e.target.value,
                            },
                          })
                        }
                        className="mt-1 w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs font-bold tabular-nums text-slate-900 focus:border-[#76B900] focus:outline-none"
                      />
                    </div>
                  ))}
                </div>
              </div>

              {productFormError && (
                <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
                  {productFormError}
                </p>
              )}

              {productForm.id && (
                <div className="border-t border-slate-100 pt-3 mt-3">
                  {showEditDeleteConfirm ? (
                    <div className="flex items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs">
                      <span className="font-semibold text-red-700">¿Eliminar este producto?</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={async () => {
                            if (productForm.id) {
                              await onDeleteProduct(productForm.id);
                              setProductModalOpen(false);
                              setShowEditDeleteConfirm(false);
                              setCatalogFeedback({ type: 'ok', text: 'Producto eliminado exitosamente.' });
                            }
                          }}
                          className="rounded bg-red-600 px-2.5 py-1 text-xs font-bold text-white hover:bg-red-700 cursor-pointer"
                        >
                          Sí, eliminar
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowEditDeleteConfirm(false)}
                          className="rounded border border-slate-200 bg-white px-2 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                        >
                          Cancelar
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setShowEditDeleteConfirm(true)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50/50 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100 transition-colors cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Eliminar producto
                    </button>
                  )}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 border-t border-slate-200 pt-3">
                <button
                  type="button"
                  onClick={closeProductModal}
                  className="rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingProduct || compressingPhoto}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#84CC16] px-4 py-1.5 text-xs font-bold text-slate-950 hover:bg-[#76B900] disabled:bg-slate-200 disabled:text-slate-400 transition-colors cursor-pointer"
                >
                  <Save className="h-3.5 w-3.5" />
                  {uploadingPhoto
                    ? 'Subiendo foto...'
                    : savingProduct
                    ? 'Guardando...'
                    : productForm.id
                    ? 'Guardar cambios'
                    : 'Crear producto'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {quickStockProduct && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-3 sm:p-4">
          <div className="flex max-h-[92vh] w-full max-w-md flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
              <div className="flex items-center gap-2">
                <PackagePlus className="h-4 w-4 text-[#76B900]" />
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Entrada rápida de stock</h3>
                  <p className="text-xs text-slate-500 truncate max-w-xs">{quickStockProduct.name} ({quickStockProduct.sku})</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setQuickStockProduct(null)}
                aria-label="Cerrar"
                className="rounded-md p-1 text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleQuickStockSubmit} className="flex-1 overflow-y-auto p-4 space-y-3.5">
              {(() => {
                const targetBranchId = isBranchLocked ? activeBranchId : (activeBranchId || branches[0]?.id);
                const currentStock = quickStockProduct.stockByBranch[targetBranchId] ?? 0;
                const addedQty = parseFloat(quickStockQty.replace(',', '.')) || 0;
                const newTotal = round2(currentStock + addedQty);

                return (
                  <>
                    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs flex items-center justify-between">
                      <div>
                        <p className="text-slate-500">Stock actual en sucursal:</p>
                        <p className="text-sm font-bold text-slate-900 font-mono">{currentStock} {quickStockProduct.unit || 'und'}</p>
                      </div>
                      <div className="text-right">
                        <p className="text-[#558B00] font-semibold">Nuevo stock total:</p>
                        <p className="text-sm font-bold text-[#558B00] font-mono">{newTotal} {quickStockProduct.unit || 'und'}</p>
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700">Cantidad nueva que ingresó *</label>
                      <input
                        type="number"
                        min="0"
                        step="any"
                        required
                        autoFocus
                        value={quickStockQty}
                        onChange={(e) => setQuickStockQty(e.target.value)}
                        placeholder="Ej: 24"
                        className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-sm font-bold tabular-nums text-slate-900 focus:border-[#76B900] focus:outline-none"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700">Costo unitario actual ($ USD)</label>
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={quickStockCost}
                        onChange={(e) => setQuickStockCost(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs tabular-nums text-slate-900 focus:border-[#76B900] focus:outline-none"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700">Nota / Referencia (opcional)</label>
                      <input
                        type="text"
                        value={quickStockNotes}
                        onChange={(e) => setQuickStockNotes(e.target.value)}
                        placeholder="Ej: Compra / Reposición proveedor"
                        className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-[#76B900] focus:outline-none"
                      />
                    </div>
                  </>
                );
              })()}

              {quickStockFeedback && (
                <p
                  className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium ${
                    quickStockFeedback.type === 'ok'
                      ? 'border-[#84CC16]/40 bg-[#F7FEE7] text-[#3F6212]'
                      : 'border-red-200 bg-red-50 text-red-700'
                  }`}
                >
                  {quickStockFeedback.type === 'ok' && (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#76B900]" />
                  )}
                  {quickStockFeedback.text}
                </p>
              )}

              <div className="flex items-center justify-end gap-2 border-t border-slate-200 pt-3">
                <button
                  type="button"
                  onClick={() => setQuickStockProduct(null)}
                  className="rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={submittingQuickStock}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#84CC16] px-4 py-1.5 text-xs font-bold text-slate-950 hover:bg-[#76B900] disabled:bg-slate-200 disabled:text-slate-400 transition-colors cursor-pointer"
                >
                  <Save className="h-3.5 w-3.5" />
                  {submittingQuickStock ? 'Guardando...' : 'Guardar entrada de stock'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {loadStockModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-3 sm:p-4">
          <div className="flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
              <div className="flex items-center gap-2">
                <PackagePlus className="h-4 w-4 text-[#76B900]" />
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Cargar stock a sucursal</h3>
                  <p className="text-xs text-slate-500">Ingreso de mercancía por tienda · {activeCashier.name}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setLoadStockModalOpen(false)}
                aria-label="Cerrar"
                className="rounded-md p-1 text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleLoadSubmit} className="flex-1 overflow-y-auto p-4 space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Sucursal destino {isBranchLocked ? '(Fija)' : ''}
                </label>
                <select
                  value={isBranchLocked ? activeBranchId : loadBranchId}
                  disabled={isBranchLocked}
                  onChange={(e) => {
                    if (!isBranchLocked) setLoadBranchId(e.target.value);
                  }}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:border-[#76B900] focus:bg-white focus:outline-none disabled:cursor-not-allowed disabled:opacity-75"
                >
                  {operationalBranches.map((branch) => (
                    <option key={branch.id} value={branch.id}>
                      {branch.name} ({branch.code})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700">Producto</label>
                <select
                  value={loadProductId}
                  onChange={(e) => setLoadProductId(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 focus:border-[#76B900] focus:bg-white focus:outline-none"
                >
                  {products.map((product) => (
                    <option key={product.id} value={product.id}>
                      {product.sku} — {product.name} (Actual:{' '}
                      {product.stockByBranch[loadBranchId] ?? 0})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Cantidad *</label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    required
                    value={loadQtyInput}
                    onChange={(e) => setLoadQtyInput(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-xs font-bold tabular-nums text-slate-900 focus:border-[#76B900] focus:bg-white focus:outline-none"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700">
                    Referencia / Proveedor (opcional)
                  </label>
                  <input
                    type="text"
                    placeholder="Ej: Factura proveedor #8841"
                    value={loadNotes}
                    onChange={(e) => setLoadNotes(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#76B900] focus:bg-white focus:outline-none"
                  />
                </div>
              </div>

              {loadFeedback && (
                <p
                  className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium ${
                    loadFeedback.type === 'ok'
                      ? 'border-[#84CC16]/40 bg-[#F7FEE7] text-[#3F6212]'
                      : 'border-red-200 bg-red-50 text-red-700'
                  }`}
                >
                  {loadFeedback.type === 'ok' && (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#76B900]" />
                  )}
                  {loadFeedback.text}
                </p>
              )}

              <div className="flex items-center justify-end gap-2 border-t border-slate-200 pt-3">
                <button
                  type="button"
                  onClick={() => setLoadStockModalOpen(false)}
                  className="rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cerrar
                </button>
                <button
                  type="submit"
                  disabled={products.length === 0 || operationalBranches.length === 0}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#84CC16] px-4 py-1.5 text-xs font-bold text-slate-950 hover:bg-[#76B900] disabled:bg-slate-200 disabled:text-slate-400 transition-colors cursor-pointer"
                >
                  <PackagePlus className="h-3.5 w-3.5" />
                  Cargar stock
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {transferStockModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-3 sm:p-4">
          <div className="flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
              <div className="flex items-center gap-2">
                <ArrowLeftRight className="h-4 w-4 text-slate-800" />
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Traslado entre sucursales</h3>
                  <p className="text-xs text-slate-500">Descuenta del origen, suma en el destino</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setTransferStockModalOpen(false)}
                aria-label="Cerrar"
                className="rounded-md p-1 text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleTransferSubmit} className="flex-1 overflow-y-auto p-4 space-y-3.5">
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Sucursal origen</label>
                  <select
                    value={fromBranchId}
                    onChange={(e) => {
                      setFromBranchId(e.target.value);
                      setTransferFeedback(null);
                    }}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:border-[#76B900] focus:bg-white focus:outline-none"
                  >
                    {operationalBranches.map((branch) => (
                      <option key={branch.id} value={branch.id}>
                        {branch.name} ({branch.code})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700">Sucursal destino</label>
                  <select
                    value={toBranchId}
                    onChange={(e) => {
                      setToBranchId(e.target.value);
                      setTransferFeedback(null);
                    }}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:border-[#76B900] focus:bg-white focus:outline-none"
                  >
                    {operationalBranches.map((branch) => (
                      <option key={branch.id} value={branch.id}>
                        {branch.name} ({branch.code})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between">
                  <label className="block text-xs font-semibold text-slate-700">Producto</label>
                  <span className="font-mono text-[11px] font-semibold tabular-nums text-slate-600">
                    Disponible: {availableInSource} und
                  </span>
                </div>
                <select
                  value={transferProductId}
                  onChange={(e) => {
                    setTransferProductId(e.target.value);
                    setTransferFeedback(null);
                  }}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 focus:border-[#76B900] focus:bg-white focus:outline-none"
                >
                  {products.map((product) => (
                    <option key={product.id} value={product.id}>
                      {product.sku} — {product.name} (Origen:{' '}
                      {product.stockByBranch[fromBranchId] ?? 0} → Destino:{' '}
                      {product.stockByBranch[toBranchId] ?? 0})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Cantidad *</label>
                  <input
                    type="number"
                    min="0"
                    max={availableInSource}
                    step="any"
                    required
                    value={transferQtyInput}
                    onChange={(e) => setTransferQtyInput(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-xs font-bold tabular-nums text-slate-900 focus:border-[#76B900] focus:bg-white focus:outline-none"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700">
                    Motivo / Guía (opcional)
                  </label>
                  <input
                    type="text"
                    placeholder="Ej: Reposición de anaquel Sucursal Norte"
                    value={transferNotes}
                    onChange={(e) => setTransferNotes(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#76B900] focus:bg-white focus:outline-none"
                  />
                </div>
              </div>

              {transferFeedback && (
                <p
                  className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium ${
                    transferFeedback.type === 'ok'
                      ? 'border-[#84CC16]/40 bg-[#F7FEE7] text-[#3F6212]'
                      : 'border-red-200 bg-red-50 text-red-700'
                  }`}
                >
                  {transferFeedback.type === 'ok' && (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#76B900]" />
                  )}
                  {transferFeedback.text}
                </p>
              )}

              <div className="flex items-center justify-end gap-2 border-t border-slate-200 pt-3">
                <button
                  type="button"
                  onClick={() => setTransferStockModalOpen(false)}
                  className="rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cerrar
                </button>
                <button
                  type="submit"
                  disabled={products.length === 0 || operationalBranches.length < 2}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:bg-slate-200 disabled:text-slate-400 transition-colors cursor-pointer"
                >
                  <ArrowLeftRight className="h-3.5 w-3.5" />
                  Registrar traslado
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {calculatorModalOpen && (
        <div className="fixed inset-0 z-50 flex flex-col bg-slate-950/60 p-2 sm:p-6 overflow-y-auto">
          <div className="relative mx-auto w-full max-w-6xl flex-1 rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden flex flex-col">
            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-4 py-3 shrink-0">
              <div className="flex items-center gap-2">
                <Calculator className="h-5 w-5 text-[#76B900]" />
                <h3 className="text-sm font-bold text-slate-900">Calculadora de precios por bulto y margen</h3>
              </div>
              <button
                type="button"
                onClick={() => setCalculatorModalOpen(false)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <X className="h-4 w-4" />
                Cerrar
              </button>
            </div>
            <div className="flex-1 overflow-y-auto">
              <BulkPricingCalculator
                products={products}
                currency={currency || 'USD'}
                exchangeRate={exchangeRate}
                onUpdateProductPricing={onUpdateProductPricing || (async () => {})}
                onBack={() => setCalculatorModalOpen(false)}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
