import { useEffect, useMemo, useRef, useState } from 'react';
import axios from 'axios';
import './App.css';

const api = axios.create({
  baseURL: import.meta.env.VITE_API_BASE || 'http://localhost:3001/api',
  withCredentials: true,
});

const navItems = [
  { label: 'Overview', icon: 'chart' },
  { label: 'Transactions', icon: 'cash' },
  { label: 'Inventory', icon: 'box' },
  { label: 'Staff', icon: 'people' },
  { label: 'Settings', icon: 'gear' },
  { label: 'Checkout', icon: 'grid' },
];

function roleNavigation(user) {
  if (user.role === 'ADMIN') return navItems;
  if (user.role === 'SUPERVISOR') {
    return navItems.filter((item) => ['Overview', 'Transactions', 'Inventory', 'Checkout'].includes(item.label));
  }
  if (user.role === 'CASHIER') {
    const allowedSections = user.allowedSections || [];
    return navItems.filter((item) =>
      item.label === 'Checkout' || allowedSections.includes(item.label.toUpperCase())
    );
  }
  return [];
}

function Icon({ name, size = 20 }) {
  const paths = {
    grid: <><rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/></>,
    chart: <><path d="M4 19V9"/><path d="M10 19V5"/><path d="M16 19v-7"/><path d="M22 19H2"/></>,
    box: <><path d="M21 8l-9-5-9 5 9 5 9-5Z"/><path d="M3 8v9l9 5 9-5V8"/><path d="M12 13v9"/></>,
    people: <><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></>,
    search: <><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></>,
    scan: <><path d="M3 7V4a1 1 0 0 1 1-1h3"/><path d="M17 3h3a1 1 0 0 1 1 1v3"/><path d="M21 17v3a1 1 0 0 1-1 1h-3"/><path d="M7 21H4a1 1 0 0 1-1-1v-3"/><path d="M7 12h10"/></>,
    bell: <><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></>,
    user: <><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></>,
    trash: <><path d="M3 6h18"/><path d="M8 6V3h8v3"/><path d="M19 6l-1 15H6L5 6"/><path d="M10 11v5"/><path d="M14 11v5"/></>,
    cash: <><rect x="2" y="5" width="20" height="14" rx="2"/><circle cx="12" cy="12" r="3"/><path d="M5 9H5.01M19 15h.01"/></>,
    gear: <><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06-1.42 1.42-.06-.06A1.65 1.65 0 0 0 16.5 18a1.65 1.65 0 0 0-1 .6 1.65 1.65 0 0 0-.4 1.1V20h-2v-.3A1.65 1.65 0 0 0 12 18a1.65 1.65 0 0 0-1 .6l-.06.06-1.42-1.42.06-.06A1.65 1.65 0 0 0 10 15.36a1.65 1.65 0 0 0-1-.6 1.65 1.65 0 0 0-1.1-.4H7v-2h.9A1.65 1.65 0 0 0 9 10.36a1.65 1.65 0 0 0-.6-1l-.06-.06L9.76 7.88l.06.06A1.65 1.65 0 0 0 11.64 8a1.65 1.65 0 0 0 1-.6A1.65 1.65 0 0 0 13 6.3V6h2v.3A1.65 1.65 0 0 0 16.36 8a1.65 1.65 0 0 0 1-.6l.06-.06 1.42 1.42-.06.06A1.65 1.65 0 0 0 18 10.64a1.65 1.65 0 0 0 1 .6 1.65 1.65 0 0 0 1.1.4h.9v2h-.9A1.65 1.65 0 0 0 19.4 15Z"/></>,
  };
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}

function formatKES(amount) {
  return `KES ${amount.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}

function createReceiptFromOrder(order, cashier) {
  return {
    receiptNumber: order.receiptNumber,
    createdAt: order.createdAt,
    cashier,
    items: order.items,
    subtotal: order.subtotalMinor / 100,
    tax: order.taxMinor / 100,
    total: order.totalMinor / 100,
    roundingMinor: order.roundingMinor || 0,
    paymentMethod: order.paymentMethod,
    mpesaReceipt: order.mpesaReceipt || '',
    phoneNumber: order.phoneNumber || '',
    cashTendered: order.cashTenderedMinor === null ? null : order.cashTenderedMinor / 100,
    change: order.changeMinor === null ? null : order.changeMinor / 100,
  };
}

function App() {
  const [activeNav, setActiveNav] = useState('Overview');
  const [user, setUser] = useState(null);
  const [authStatus, setAuthStatus] = useState('loading');
  const [authError, setAuthError] = useState('');
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [loginSubmitting, setLoginSubmitting] = useState(false);
  const [products, setProducts] = useState([]);
  const [catalogError, setCatalogError] = useState('');
  const [category, setCategory] = useState('All');
  const [search, setSearch] = useState('');
  const [inventorySearch, setInventorySearch] = useState('');
  const [inventory, setInventory] = useState([]);
  const [inventoryError, setInventoryError] = useState('');
  const [cart, setCart] = useState([]);
  const [heldSales, setHeldSales] = useState([]);
  const [heldSalesOpen, setHeldSalesOpen] = useState(false);
  const [orderComplete, setOrderComplete] = useState(false);
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState('mpesa');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [paymentOrderId, setPaymentOrderId] = useState(null);
  const [paymentOrder, setPaymentOrder] = useState(null);
  const [paymentMayBePending, setPaymentMayBePending] = useState(false);
  const [cashTendered, setCashTendered] = useState('');
  const [paymentStatus, setPaymentStatus] = useState('idle');
  const [paymentError, setPaymentError] = useState('');
  const [receipt, setReceipt] = useState(null);
  const autoPrintedReceipt = useRef(null);
  const orderIdempotencyKey = useRef(null);
  const orderSubmissionInFlight = useRef(false);
  const [receiptStore, setReceiptStore] = useState({
    name: 'Smart Supermarket',
    email: 'admin@smartsupermarket.co.ke',
    phone: '+254 712 345 678',
    address: 'Nairobi, Kenya',
  });
  const [receiptStoreError, setReceiptStoreError] = useState('');
  const [staffMembers, setStaffMembers] = useState([]);
  const [recentOrders, setRecentOrders] = useState([]);
  const [salesSummary, setSalesSummary] = useState({ grossMinor: 0, yesterdayGrossMinor: 0, orders: 0, refunds: 0 });
  const [dailySales, setDailySales] = useState([]);
  const [transactionSearch, setTransactionSearch] = useState('');
  const [salesError, setSalesError] = useState('');
  const [staffError, setStaffError] = useState('');
  const [staffModalOpen, setStaffModalOpen] = useState(false);
  const [newStaff, setNewStaff] = useState({ name: '', email: '', role: 'CASHIER', password: '' });
  const [staffSubmitting, setStaffSubmitting] = useState(false);
  const [staffBusyId, setStaffBusyId] = useState('');
  const [accessMember, setAccessMember] = useState(null);
  const [accessPermissions, setAccessPermissions] = useState([]);
  const [permissionsSubmitting, setPermissionsSubmitting] = useState(false);
  const [permissionsError, setPermissionsError] = useState('');
  const [productModalOpen, setProductModalOpen] = useState(false);
  const [productSubmitting, setProductSubmitting] = useState(false);
  const [productIdBeingEdited, setProductIdBeingEdited] = useState('');
  const [newProduct, setNewProduct] = useState({ name: '', detail: '', sku: '', category: 'Dairy', price: '', stock: '' });
  const [storeSettings, setStoreSettings] = useState({
    name: 'Smart Supermarket',
    email: 'admin@smartsupermarket.co.ke',
    phone: '+254 712 345 678',
    address: 'Nairobi, Kenya',
  });

  const categories = ['All', 'Dairy', 'Bakery', 'Fruits', 'Vegetables', 'Drinks'];
  const visibleNavItems = user ? roleNavigation(user) : [];

  useEffect(() => {
    api.get('/auth/me')
      .then(({ data }) => {
        setUser(data.user);
        setActiveNav(data.user.role === 'CASHIER' ? 'Checkout' : 'Overview');
        setAuthStatus('authenticated');
      })
      .catch(() => setAuthStatus('signed-out'));
  }, []);

  useEffect(() => {
    if (!user || user.role !== 'ADMIN' || activeNav !== 'Staff') return;
    api.get('/admin/staff')
      .then(({ data }) => {
        setStaffMembers(data.staff);
        setStaffError('');
      })
      .catch((error) => {
        setStaffError(error.response?.data?.error || 'Could not load staff accounts.');
      });
  }, [activeNav, user]);

  useEffect(() => {
    if (!user) return;
    api.get('/catalog')
      .then(({ data }) => {
        setProducts(data.products);
        setCatalogError('');
      })
      .catch((error) => {
        setProducts([]);
        setCatalogError(error.response?.data?.error || 'Could not load products from the catalog.');
      });
  }, [user]);

  useEffect(() => {
    if (!user) return;
    api.get('/store/receipt')
      .then(({ data }) => {
        setReceiptStore(data.store);
        setReceiptStoreError('');
      })
      .catch((error) => {
        setReceiptStoreError(error.response?.data?.error || 'Could not load store receipt details.');
      });
  }, [user]);

  useEffect(() => {
    if (paymentStatus !== 'success' || !receipt ||
        autoPrintedReceipt.current === receipt.receiptNumber) return undefined;
    autoPrintedReceipt.current = receipt.receiptNumber;
    const printTimer = setTimeout(() => window.print(), 300);
    return () => clearTimeout(printTimer);
  }, [paymentStatus, receipt]);

  useEffect(() => {
    if (!paymentOrderId || !['processing', 'review'].includes(paymentStatus)) return undefined;
    let active = true;
    let timer;
    const pollPaymentStatus = async () => {
      try {
        const { data } = await api.get(`/orders/${paymentOrderId}/payment-status`);
        if (!active) return;
        const { order } = data;
        setPaymentOrder(order);
        if (order.status === 'COMPLETED') {
          setReceipt(createReceiptFromOrder(order, user.name));
          setPaymentMayBePending(false);
          setPaymentStatus('success');
          setOrderComplete(true);
          return;
        }
        if (order.status === 'FAILED') {
          setPaymentMayBePending(false);
          setPaymentError('M-Pesa payment was not completed. You can send a new prompt.');
          setPaymentStatus('failed');
          return;
        }
        if (order.status === 'PAYMENT_REVIEW') {
          setPaymentStatus('review');
          setPaymentError('Safaricom has not confirmed this payment yet. Keep this screen open; do not send another prompt.');
        } else {
          setPaymentStatus('processing');
          setPaymentError('');
        }
      } catch (error) {
        if (!active) return;
        setPaymentError(error.response?.data?.error || 'Could not refresh the M-Pesa payment status.');
      }
      timer = setTimeout(pollPaymentStatus, paymentStatus === 'review' ? 6000 : 3000);
    };
    pollPaymentStatus();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [paymentOrderId, paymentStatus, user]);

  useEffect(() => {
    if (!user || activeNav !== 'Inventory' ||
        (!['ADMIN', 'SUPERVISOR'].includes(user.role) &&
          !(user.role === 'CASHIER' && user.allowedSections?.includes('INVENTORY')))) return;
    api.get('/inventory')
      .then(({ data }) => {
        setInventory(data.inventory);
        setInventoryError('');
      })
      .catch((error) => setInventoryError(error.response?.data?.error || 'Could not load inventory.'));
  }, [activeNav, user]);

  useEffect(() => {
    if (!user || !['Overview', 'Transactions'].includes(activeNav) ||
        (!['ADMIN', 'SUPERVISOR'].includes(user.role) &&
          !(user.role === 'CASHIER' && activeNav === 'Transactions' && user.allowedSections?.includes('TRANSACTIONS')))) return;
    api.get('/sales')
      .then(({ data }) => {
        setRecentOrders(data.orders);
        setSalesSummary(data.summary);
        setDailySales(data.dailySales);
        setSalesError('');
      })
      .catch((error) => setSalesError(error.response?.data?.error || 'Could not load transactions.'));
  }, [activeNav, user]);

  useEffect(() => {
    if (!user || !['ADMIN', 'SUPERVISOR'].includes(user.role) || activeNav !== 'Overview') return;
    api.get('/inventory')
      .then(({ data }) => {
        setInventory(data.inventory);
        setInventoryError('');
      })
      .catch((error) => setInventoryError(error.response?.data?.error || 'Could not load inventory.'));
  }, [activeNav, user]);

  useEffect(() => {
    if (!user || user.role !== 'ADMIN' || activeNav !== 'Settings') return;
    api.get('/settings/store')
      .then(({ data }) => {
        setStoreSettings(data.store);
        setReceiptStore(data.store);
      })
      .catch(() => setStaffError('Could not load store settings.'));
  }, [activeNav, user]);

  const signIn = async (event) => {
    event.preventDefault();
    setLoginSubmitting(true);
    setAuthError('');
    try {
      const { data } = await api.post('/auth/login', { email: loginEmail, password: loginPassword });
      setUser(data.user);
      setActiveNav(data.user.role === 'CASHIER' ? 'Checkout' : 'Overview');
      setLoginPassword('');
      setAuthStatus('authenticated');
    } catch (error) {
      setAuthError(error.response?.data?.error || 'Unable to reach the sign-in service. Please try again.');
    } finally {
      setLoginSubmitting(false);
    }
  };

  const signOut = async () => {
    try {
      await api.post('/auth/logout');
    } catch (error) {
      setAuthError(error.response?.data?.error || 'Could not sign out. Please try again.');
      return;
    }
    setUser(null);
    setReceipt(null);
    setActiveNav('Overview');
    setAuthStatus('signed-out');
    setAuthError('');
  };

  const saveStoreSettings = async () => {
    try {
      const { data } = await api.put('/settings/store', { store: storeSettings });
      setStoreSettings(data.store);
      setReceiptStore(data.store);
      setStaffError('');
    } catch (error) {
      setStaffError(error.response?.data?.error || 'Could not save store settings.');
    }
  };

  const createStaffAccount = async (event) => {
    event.preventDefault();
    setStaffSubmitting(true);
    setStaffError('');
    try {
      await api.post('/admin/staff', newStaff);
      const { data } = await api.get('/admin/staff');
      setStaffMembers(data.staff);
      setNewStaff({ name: '', email: '', role: 'CASHIER', password: '' });
      setStaffModalOpen(false);
    } catch (error) {
      setStaffError(error.response?.data?.error || 'Could not create the staff account.');
    } finally {
      setStaffSubmitting(false);
    }
  };

  const toggleStaffStatus = async (member) => {
    setStaffBusyId(member.id);
    setStaffError('');
    try {
      await api.patch(`/admin/staff/${member.id}/status`, { isActive: !member.is_active });
      setStaffMembers((current) => current.map((item) =>
        item.id === member.id ? { ...item, is_active: !member.is_active } : item
      ));
    } catch (error) {
      setStaffError(error.response?.data?.error || 'Could not update the staff account.');
    } finally {
      setStaffBusyId('');
    }
  };

  const openAccessEditor = (member) => {
    setAccessMember(member);
    setAccessPermissions(member.permissions || []);
    setPermissionsError('');
  };

  const saveCashierAccess = async (event) => {
    event.preventDefault();
    if (!accessMember) return;
    setPermissionsSubmitting(true);
    setPermissionsError('');
    try {
      const { data } = await api.put(`/admin/staff/${accessMember.id}/permissions`, {
        sections: accessPermissions,
      });
      setStaffMembers((current) => current.map((member) =>
        member.id === accessMember.id ? { ...member, permissions: data.permissions } : member
      ));
      setAccessMember(null);
    } catch (error) {
      setPermissionsError(error.response?.data?.error || 'Could not update cashier access.');
    } finally {
      setPermissionsSubmitting(false);
    }
  };

  const openProductEditor = (product = null) => {
    setInventoryError('');
    setProductIdBeingEdited(product?.id || '');
    setNewProduct(product ? {
      name: product.name,
      detail: product.detail || '',
      sku: product.sku,
      category: product.category,
      price: String(product.price),
      stock: '',
    } : { name: '', detail: '', sku: '', category: 'Dairy', price: '', stock: '' });
    setProductModalOpen(true);
  };

  const createProduct = async (event) => {
    event.preventDefault();
    setProductSubmitting(true);
    setInventoryError('');
    try {
      const productPayload = {
        name: newProduct.name,
        detail: newProduct.detail,
        sku: newProduct.sku,
        category: newProduct.category,
        price: Number(newProduct.price),
      };
      if (productIdBeingEdited) {
        await api.patch(`/admin/products/${productIdBeingEdited}`, productPayload);
      } else {
        await api.post('/admin/products', {
          ...productPayload,
          stock: Number(newProduct.stock),
        });
      }
      const [{ data: inventoryData }, { data: catalogData }] = await Promise.all([
        api.get('/inventory'),
        api.get('/catalog'),
      ]);
      setInventory(inventoryData.inventory);
      setProducts(catalogData.products);
      setProductIdBeingEdited('');
      setNewProduct({ name: '', detail: '', sku: '', category: 'Dairy', price: '', stock: '' });
      setProductModalOpen(false);
    } catch (error) {
      setInventoryError(error.response?.data?.error || `Could not ${productIdBeingEdited ? 'update' : 'create'} the product.`);
    } finally {
      setProductSubmitting(false);
    }
  };
  const filteredProducts = products.filter((product) =>
    (category === 'All' || product.category === category) &&
    product.name.toLowerCase().includes(search.toLowerCase())
  );
  const subtotal = useMemo(() => Math.round(cart.reduce((sum, item) => sum + item.price * 100 * item.quantity, 0)) / 100, [cart]);
  const tax = Math.round(subtotal * 100 * 0.16) / 100;
  const total = Math.round((subtotal + tax) * 100) / 100;
  const mpesaRoundedTotal = Math.round(total);
  const mpesaRoundingMinor = paymentOrder?.roundingMinor ??
    (mpesaRoundedTotal * 100 - Math.round(total * 100));
  const displayedPaymentTotal = paymentMethod === 'mpesa'
    ? (paymentOrder ? paymentOrder.totalMinor / 100 : mpesaRoundedTotal)
    : total;
  const filteredInventory = inventory.filter((item) =>
    `${item.name} ${item.sku} ${item.category}`.toLowerCase().includes(inventorySearch.toLowerCase())
  );
  const filteredOrders = recentOrders.filter((order) =>
    `${order.id} ${order.customer} ${order.cashier} ${order.payment} ${order.status}`.toLowerCase()
      .includes(transactionSearch.toLowerCase())
  );
  const inventoryValue = inventory.reduce((sum, item) => sum + item.stock * item.price, 0);
  const lowStockCount = inventory.filter((item) => item.stock <= 10).length;
  const averageOrderMinor = salesSummary.orders ? Math.round(salesSummary.grossMinor / salesSummary.orders) : 0;
  const salesChange = salesSummary.yesterdayGrossMinor
    ? Math.round(((salesSummary.grossMinor - salesSummary.yesterdayGrossMinor) / salesSummary.yesterdayGrossMinor) * 100)
    : null;
  const chartDays = Array.from({ length: 7 }, (_, index) => {
    const date = new Date();
    date.setDate(date.getDate() - (6 - index));
    const isoDate = new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    const sales = dailySales.find((day) => day.date === isoDate);
    return {
      label: date.toLocaleDateString('en-US', { weekday: 'short' }),
      amount: sales ? sales.grossMinor / 100 : 0,
    };
  });
  const maxDailySales = Math.max(1, ...chartDays.map((day) => day.amount));

  const adjustStock = (id, delta) => {
    api.patch(`/inventory/${id}`, { delta })
      .then(({ data }) => setInventory((current) =>
        current.map((item) => item.id === id ? { ...item, stock: data.stock } : item)
      ))
      .catch((error) => setInventoryError(error.response?.data?.error || 'Could not update stock.'));
  };
  const restockAll = () => {
    api.post('/inventory/restock-all', { quantity: 10 })
      .then(() => api.get('/inventory'))
      .then(({ data }) => setInventory(data.inventory))
      .catch((error) => setInventoryError(error.response?.data?.error || 'Could not restock inventory.'));
  };
  const exportTransactions = () => {
    const columns = ['Order', 'Date', 'Customer', 'Cashier', 'Items', 'Payment', 'Total KES', 'Cash received KES', 'Change KES', 'Status'];
    const escapeCsv = (value) => `"${String(value ?? '').replaceAll('"', '""')}"`;
    const rows = filteredOrders.map((order) => [
      order.id, order.date, order.customer, order.cashier, order.items, order.payment,
      order.total, order.cashTendered ?? '', order.change ?? '', order.status,
    ]);
    const csv = [columns, ...rows].map((row) => row.map(escapeCsv).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'smart-pos-transactions.csv';
    link.click();
    URL.revokeObjectURL(url);
  };
  const addToCart = (product) => {
    setOrderComplete(false);
    setCart((current) => {
      const existing = current.find((item) => item.id === product.id);
      if (existing) return current.map((item) => item.id === product.id ? { ...item, quantity: item.quantity + 1 } : item);
      return [...current, { ...product, quantity: 1 }];
    });
  };

  const changeQuantity = (id, delta) => setCart((current) =>
    current.map((item) => item.id === id ? { ...item, quantity: item.quantity + delta } : item).filter((item) => item.quantity > 0)
  );
  const removeItem = (id) => setCart((current) => current.filter((item) => item.id !== id));
  const holdCurrentSale = () => {
    if (!cart.length) return;
    setHeldSales((current) => [
      ...current,
      { id: crypto.randomUUID(), heldAt: new Date().toISOString(), items: cart.map((item) => ({ ...item })) },
    ]);
    setCart([]);
    setOrderComplete(false);
    setReceipt(null);
  };
  const resumeHeldSale = (id) => {
    const heldSale = heldSales.find((sale) => sale.id === id);
    if (!heldSale) return;
    const currentSale = cart.length
      ? { id: crypto.randomUUID(), heldAt: new Date().toISOString(), items: cart.map((item) => ({ ...item })) }
      : null;
    setHeldSales((current) => [
      ...current.filter((sale) => sale.id !== id),
      ...(currentSale ? [currentSale] : []),
    ]);
    setCart(heldSale.items.map((item) => ({ ...item })));
    setOrderComplete(false);
    setReceipt(null);
    setHeldSalesOpen(false);
  };
  const completeOrder = () => {
    if (!cart.length) return;
    orderIdempotencyKey.current = crypto.randomUUID();
    setPaymentOrderId(null);
    setPaymentOrder(null);
    setPaymentMayBePending(false);
    setPaymentStatus('idle');
    setCashTendered('');
    setPaymentError('');
    setReceipt(null);
    setPaymentOpen(true);
  };

  const submitPayment = async () => {
    const digits = phoneNumber.replace(/\D/g, '');
    if (!/^(?:254(?:7|1)\d{8}|0(?:7|1)\d{8}|(?:7|1)\d{8})$/.test(digits)) {
      setPaymentStatus('error');
      setPaymentError('Enter a valid Kenyan mobile number.');
      return;
    }
    if (orderSubmissionInFlight.current) return;
    setPaymentError('');
    orderSubmissionInFlight.current = true;
    setPaymentStatus('submitting');
    try {
      const { data } = await api.post('/mpesa/stk-push', {
        idempotencyKey: orderIdempotencyKey.current,
        items: cart.map((item) => ({ id: item.id, quantity: item.quantity })),
        phoneNumber,
      });
      setPaymentOrder(data.order);
      setPaymentOrderId(data.order.id);
      if (data.order.status === 'COMPLETED') {
        setReceipt(createReceiptFromOrder(data.order, user.name));
        setPaymentMayBePending(false);
        setPaymentStatus('success');
        setOrderComplete(true);
      } else if (data.order.status === 'FAILED') {
        setPaymentMayBePending(false);
        setPaymentStatus('failed');
        setPaymentError('M-Pesa payment was not completed. You can send a new prompt.');
      } else {
        setPaymentMayBePending(true);
        setPaymentStatus(data.order.status === 'PAYMENT_REVIEW' ? 'review' : 'processing');
        setPaymentError(data.message || '');
      }
    } catch (error) {
      const order = error.response?.data?.order;
      if (order) {
        setPaymentOrder(order);
        setPaymentOrderId(order.id);
        if (order.status === 'FAILED') {
          setPaymentMayBePending(false);
          setPaymentStatus('failed');
        } else {
          setPaymentMayBePending(true);
          setPaymentStatus(order.status === 'PAYMENT_REVIEW' ? 'review' : 'processing');
        }
      } else {
        setPaymentMayBePending(!error.response || error.response.status >= 500);
        setPaymentStatus('error');
      }
      setPaymentError(error.response?.data?.error || 'Could not start the M-Pesa prompt. Retry with this same checkout before starting another sale.');
    } finally {
      orderSubmissionInFlight.current = false;
    }
  };

  const confirmPayment = async () => {
    if (orderSubmissionInFlight.current) return;
    if (paymentMethod === 'mpesa') return;
    setPaymentError('');
    if (paymentMethod === 'cash') {
      const tendered = Number(cashTendered);
      if (!Number.isFinite(tendered) || tendered < total) {
        setPaymentStatus('error');
        setPaymentError(`Cash received must be at least ${formatKES(total)}.`);
        return;
      }
    }
    orderSubmissionInFlight.current = true;
    setPaymentStatus('submitting');
    try {
      const { data } = await api.post('/orders', {
        idempotencyKey: orderIdempotencyKey.current,
        items: cart.map((item) => ({ id: item.id, quantity: item.quantity })),
        paymentMethod: paymentMethod.toUpperCase(),
        cashTendered: paymentMethod === 'cash' ? Number(cashTendered) : undefined,
      });
      setReceipt(createReceiptFromOrder(data.order, user.name));
      setPaymentStatus('success');
      setOrderComplete(true);
    } catch (error) {
      setPaymentStatus('error');
      setPaymentError(error.response?.data?.error || 'Could not complete the order.');
    } finally {
      orderSubmissionInFlight.current = false;
    }
  };

  const closePayment = () => {
    if (paymentMayBePending) return;
    setPaymentOpen(false);
    setPaymentOrderId(null);
    setPaymentOrder(null);
    setPaymentMayBePending(false);
    setPaymentStatus('idle');
    setPaymentError('');
    setCashTendered('');
  };

  if (authStatus === 'loading') {
    return <div className="auth-loading">Loading your secure session…</div>;
  }

  if (authStatus !== 'authenticated' || !user) {
    return (
      <main className="login-page">
        <section className="login-card">
          <div className="brand login-brand">
            <div className="brand-mark"><span>+</span></div>
            <div><strong>SMART</strong><span>POS</span></div>
          </div>
          <p className="login-eyebrow">STORE MANAGEMENT</p>
          <h1>Welcome back</h1>
          <p className="login-description">Sign in to your Smart POS account to continue.</p>
          <form onSubmit={signIn}>
            <label>Email address
              <input type="email" autoComplete="username" value={loginEmail} onChange={(event) => setLoginEmail(event.target.value)} required />
            </label>
            <label>Password
              <input type="password" autoComplete="current-password" value={loginPassword} onChange={(event) => setLoginPassword(event.target.value)} required />
            </label>
            {authError && <p className="login-error" role="alert">{authError}</p>}
            <button type="submit" disabled={loginSubmitting}>{loginSubmitting ? 'Signing in…' : 'Sign in'}</button>
          </form>
          <p className="login-help">Ask your store administrator for an account if you don’t have one.</p>
        </section>
      </main>
    );
  }

  return (
    <div className="pos-shell">
      <aside className="sidebar">
        <div className="brand" aria-label="Smart POS">
          <div className="brand-mark"><span>+</span></div>
          <div><strong>SMART</strong><span>POS</span></div>
        </div>
        <nav className="main-nav" aria-label="Main navigation">
          {visibleNavItems.map((item) => (
            <button key={item.label} className={activeNav === item.label ? 'nav-item active' : 'nav-item'} onClick={() => setActiveNav(item.label)}>
              <Icon name={item.icon}/><span>{item.label}</span>
            </button>
          ))}
        </nav>
        <div className="sidebar-footer">
          <div className="profile">
            <div className="avatar"><Icon name="user" size={18}/></div>
            <div><strong>{user.name}</strong><span>{user.role.toLowerCase()}</span></div>
          </div>
          <button className="signout-button" onClick={signOut}>Sign out</button>
        </div>
      </aside>

      <main className="workspace">
        <header className="topbar">
          <div><p className="eyebrow">{new Intl.DateTimeFormat('en-KE', { dateStyle: 'full' }).format(new Date())}</p><h1>{activeNav}</h1></div>
          <div className="topbar-actions">
            <button className="icon-button" aria-label="Notifications"><Icon name="bell"/></button>
            <button className="shift-button"><span className="status-dot"/> Shift open</button>
            <button className="mobile-signout" onClick={signOut}>Sign out</button>
          </div>
        </header>

        {activeNav === 'Checkout' ? (
          <div className="checkout-layout">
            <section className="catalog-panel">
              <div className="catalog-tools">
                <label className="search-box">
                  <Icon name="search" size={19}/>
                  <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search products"/>
                  <kbd>⌘ K</kbd>
                </label>
                <button className="scan-button" aria-label="Scan barcode"><Icon name="scan"/></button>
              </div>
              {catalogError && <p className="staff-error" role="alert">{catalogError}</p>}
              <div className="category-tabs" role="tablist">
                {categories.map((item) => (
                  <button key={item} role="tab" aria-selected={category === item} className={category === item ? 'category active' : 'category'} onClick={() => setCategory(item)}>{item}</button>
                ))}
              </div>
              <div className="product-grid">
                {filteredProducts.map((product) => (
                  <button key={product.id} className="product-card" onClick={() => addToCart(product)} disabled={product.stock === 0}>
                    <div className={`product-art ${product.tone}`}><span>{product.emoji}</span></div>
                    <div className="product-info">
                      <div><strong>{product.name}</strong><span>{product.stock === 0 ? 'Out of stock' : product.detail}</span></div>
                      <b>{formatKES(product.price)}</b>
                    </div>
                  </button>
                ))}
              </div>
              {!catalogError && !filteredProducts.length && <div className="inventory-empty">No products match your search.</div>}
            </section>

            <aside className="cart-panel">
              <div className="cart-heading">
                <div><p>Current sale</p><h2>Order #1048</h2></div>
                <button className="clear-button" onClick={() => setCart([])}>Clear</button>
              </div>
              <div className="cart-actions">
                <button className="hold-sale-button" onClick={holdCurrentSale} disabled={!cart.length}>Hold sale</button>
                <button className="view-held-sales-button" onClick={() => setHeldSalesOpen(true)} disabled={!heldSales.length}>
                  Held sales ({heldSales.length})
                </button>
              </div>
              <div className="cart-items">
                {cart.length ? cart.map((item) => (
                  <div className="cart-item" key={item.id}>
                    <div className={`cart-thumb ${item.tone}`}>{item.emoji}</div>
                    <div className="cart-item-details">
                      <strong>{item.name}</strong><span>{formatKES(item.price)}</span>
                      <div className="quantity-control">
                        <button onClick={() => changeQuantity(item.id, -1)} aria-label={`Decrease ${item.name}`}>−</button>
                        <span>{item.quantity}</span>
                        <button onClick={() => changeQuantity(item.id, 1)} aria-label={`Increase ${item.name}`}>+</button>
                      </div>
                    </div>
                    <div className="cart-item-end">
                      <button className="remove-button" onClick={() => removeItem(item.id)} aria-label={`Remove ${item.name}`}><Icon name="trash" size={16}/></button>
                      <strong>{formatKES(item.price * item.quantity)}</strong>
                    </div>
                  </div>
                )) : (
                  <div className="empty-cart"><div>🛒</div><strong>Your cart is empty</strong><span>Select products to start an order</span></div>
                )}
              </div>
              <div className="cart-summary">
                <div><span>Subtotal</span><strong>{formatKES(subtotal)}</strong></div>
                <div><span>Tax (16%)</span><strong>{formatKES(tax)}</strong></div>
                <div className="total-row"><span>Total</span><strong>{formatKES(total)}</strong></div>
                <button className={orderComplete ? 'pay-button complete' : 'pay-button'} onClick={completeOrder} disabled={!cart.length}>
                  {orderComplete ? '✓ Payment complete' : `Charge ${formatKES(total)}`}
                </button>
              </div>
            </aside>
          </div>
        ) : activeNav === 'Inventory' ? (
          <section className="inventory-view">
            <div className="inventory-summary">
              <article>
                <span>Stock value</span>
                <strong>{formatKES(inventoryValue)}</strong>
              </article>
              <article>
                <span>Products</span>
                <strong>{inventory.length}</strong>
              </article>
              <article>
                <span>Low stock</span>
                <strong className={lowStockCount ? 'warning-count' : ''}>{lowStockCount}</strong>
              </article>
            </div>

            <div className="inventory-toolbar">
              <label className="search-box inventory-search">
                <Icon name="search" size={19}/>
                <input
                  value={inventorySearch}
                  onChange={(event) => setInventorySearch(event.target.value)}
                  placeholder="Search inventory"
                />
              </label>
              <div className="inventory-actions">
                {user.role === 'ADMIN' && <button className="add-stock-button secondary-action" onClick={() => openProductEditor()}>+ Add product</button>}
                {user.role !== 'CASHIER' && <button className="add-stock-button" onClick={restockAll}>+ Restock all</button>}
              </div>
            </div>

            {inventoryError && <p className="staff-error" role="alert">{inventoryError}</p>}
            <div className="inventory-table-wrap">
              <table className="inventory-table">
                <thead>
                  <tr>
                    <th>Product</th>
                    <th>Category</th>
                    <th>In stock</th>
                    <th>Sold today</th>
                    <th>Unit price</th>
                    <th>Status</th>
                    {user.role === 'ADMIN' && <th>Actions</th>}
                  </tr>
                </thead>
                <tbody>
                  {filteredInventory.map((item) => (
                    <tr key={item.id}>
                      <td>
                        <div className="inventory-product">
                          <strong>{item.name}</strong>
                          <span>{item.sku}</span>
                        </div>
                      </td>
                      <td>{item.category}</td>
                      <td>
                        {user.role === 'CASHIER' ? item.stock : (
                          <div className="stock-control">
                            <button onClick={() => adjustStock(item.id, -1)} aria-label={`Reduce ${item.name} stock`}>−</button>
                            <strong>{item.stock}</strong>
                            <button onClick={() => adjustStock(item.id, 1)} aria-label={`Add ${item.name} stock`}>+</button>
                          </div>
                        )}
                      </td>
                      <td>{item.soldToday}</td>
                      <td>{formatKES(item.price)}</td>
                      <td>
                        <span className={item.stock <= 10 ? 'stock-status low' : 'stock-status'}>
                          {item.stock <= 10 ? 'Low stock' : 'In stock'}
                        </span>
                      </td>
                      {user.role === 'ADMIN' && (
                        <td><button className="row-edit-button" onClick={() => openProductEditor(item)}>Edit</button></td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
              {!filteredInventory.length && (
                <div className="inventory-empty">No inventory items match your search.</div>
              )}
            </div>
          </section>
        ) : activeNav === 'Overview' ? (
          <section className="admin-view overview-view">
            {salesError && <p className="staff-error" role="alert">{salesError}</p>}
            {inventoryError && <p className="staff-error" role="alert">{inventoryError}</p>}
            <div className="metric-grid">
              <article className="metric-card">
                <span>Today’s sales</span>
                <strong>{formatKES(salesSummary.grossMinor / 100)}</strong>
                <small className={salesChange === null || salesChange >= 0 ? 'positive' : 'warning-text'}>
                  {salesChange === null ? 'No sales yesterday to compare' : `${salesChange >= 0 ? '+' : ''}${salesChange}% from yesterday`}
                </small>
              </article>
              <article className="metric-card">
                <span>Orders</span>
                <strong>{salesSummary.orders}</strong>
                <small>Completed or refunded today</small>
              </article>
              <article className="metric-card">
                <span>Average order</span>
                <strong>{formatKES(averageOrderMinor / 100)}</strong>
                <small>Based on completed sales today</small>
              </article>
              <article className="metric-card">
                <span>Low stock items</span>
                <strong>{lowStockCount}</strong>
                <small className="warning-text">Needs attention</small>
              </article>
            </div>

            <div className="overview-grid">
              <article className="admin-card sales-chart-card">
                <div className="admin-card-heading">
                  <div><span>Revenue</span><h3>Weekly sales</h3></div>
                  <button>This week⌄</button>
                </div>
                <div className="sales-chart" aria-label="Weekly sales chart">
                  {chartDays.map((day) => (
                    <div className="chart-column" key={day.label}>
                      <span title={formatKES(day.amount)} style={{ height: `${Math.max(3, (day.amount / maxDailySales) * 100)}%` }} />
                      <small>{day.label}</small>
                    </div>
                  ))}
                </div>
              </article>

              <article className="admin-card category-card">
                <div className="admin-card-heading"><div><span>Store operations</span><h3>Admin services</h3></div></div>
                <div className="admin-service-links">
                  {user.role === 'ADMIN' && <button onClick={() => setActiveNav('Staff')}><Icon name="people" size={17}/>Manage cashiers and staff<span>›</span></button>}
                  <button onClick={() => setActiveNav('Inventory')}><Icon name="box" size={17}/>Manage products and stock<span>›</span></button>
                  <button onClick={() => setActiveNav('Transactions')}><Icon name="cash" size={17}/>Review transactions<span>›</span></button>
                  {user.role === 'ADMIN' && <button onClick={() => setActiveNav('Settings')}><Icon name="gear" size={17}/>Store settings<span>›</span></button>}
                </div>
              </article>
            </div>

            <article className="admin-card recent-orders">
              <div className="admin-card-heading">
              <div><span>Latest activity</span><h3>Recent transactions</h3></div>
              <button onClick={() => setActiveNav('Transactions')}>View all</button>
              </div>
              <div className="compact-table-wrap">
                <table>
                  <thead><tr><th>Order</th><th>Customer</th><th>Payment</th><th>Time</th><th>Total</th><th>Status</th></tr></thead>
                  <tbody>
                    {recentOrders.slice(0, 3).map((order) => (
                      <tr key={order.id}>
                        <td><strong>{order.id}</strong></td><td>{order.customer}</td><td>{order.payment}</td><td>{order.time}</td>
                        <td><strong>{formatKES(order.total)}</strong></td>
                        <td><span className="table-status">{order.status}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!recentOrders.length && <div className="inventory-empty">No transactions recorded yet.</div>}
              </div>
            </article>
          </section>
        ) : activeNav === 'Transactions' ? (
          <section className="admin-view">
            <div className="sales-toolbar">
              <div><strong>Transaction history</strong><span>Showing the latest {recentOrders.length} orders</span></div>
              <button className="add-stock-button" onClick={exportTransactions}>Export CSV</button>
            </div>
            {salesError && <p className="staff-error" role="alert">{salesError}</p>}
            <div className="metric-grid sales-metrics">
              <article className="metric-card"><span>Today’s completed sales</span><strong>{formatKES(salesSummary.grossMinor / 100)}</strong><small>Completed orders only</small></article>
              <article className="metric-card"><span>Orders today</span><strong>{salesSummary.orders}</strong><small>{salesSummary.refunds} refunded</small></article>
              <article className="metric-card"><span>Average sale</span><strong>{formatKES(averageOrderMinor / 100)}</strong><small>Today</small></article>
            </div>
            <article className="admin-card sales-table-card">
              <div className="admin-card-heading">
                <div><span>Transactions</span><h3>Recent orders</h3></div>
                <label className="search-box transaction-search">
                  <Icon name="search" size={17}/>
                  <input value={transactionSearch} onChange={(event) => setTransactionSearch(event.target.value)} placeholder="Search orders, staff, payment"/>
                </label>
              </div>
              <div className="compact-table-wrap">
                <table className="transaction-table">
                  <thead><tr><th>Order</th><th>Date</th><th>Cashier</th><th>Items</th><th>Payment</th><th>Total</th><th>Cash received</th><th>Change</th><th>Status</th></tr></thead>
                  <tbody>
                    {filteredOrders.map((order) => (
                      <tr key={order.id}>
                        <td><strong>{order.id}</strong><small>{order.customer}</small></td>
                        <td>{order.date} {order.time}</td><td>{order.cashier}</td><td>{order.items}</td><td>{order.payment}</td>
                        <td><strong>{formatKES(order.total)}</strong></td>
                        <td>{order.cashTendered === null ? '—' : formatKES(order.cashTendered)}</td>
                        <td>{order.change === null ? '—' : formatKES(order.change)}</td>
                        <td><span className={order.status === 'Refunded' ? 'table-status refunded' : 'table-status'}>{order.status}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!filteredOrders.length && <div className="inventory-empty">No transactions match your search.</div>}
              </div>
            </article>
          </section>
        ) : activeNav === 'Staff' ? (
          <section className="admin-view">
            <div className="sales-toolbar">
              <div><strong>Team management</strong><span>{staffMembers.length} staff accounts · create cashier or supervisor logins</span></div>
              <button className="add-stock-button" onClick={() => { setStaffError(''); setStaffModalOpen(true); }}>+ Add cashier / staff</button>
            </div>
            {staffError && <p className="staff-error" role="alert">{staffError}</p>}
            <p className="staff-access-note">Cashiers always have Checkout. Inventory and Transactions can be granted as read-only areas.</p>
            <div className="staff-grid">
              {staffMembers.map((member) => (
                <article className="staff-card" key={member.id}>
                  <div className="staff-avatar">{member.name.split(' ').map((part) => part[0]).join('').slice(0, 2)}</div>
                  <div className="staff-details">
                    <strong>{member.name}</strong><span>{member.email}</span>
                  </div>
                  <span className={member.is_active ? 'staff-status online' : 'staff-status'}>{member.is_active ? 'Active' : 'Disabled'}</span>
                  <div className="staff-stats">
                    <div><span>Role</span><strong>{member.role.toLowerCase()}</strong></div>
                    <div><span>Joined</span><strong>{new Date(member.created_at).toLocaleDateString()}</strong></div>
                  </div>
                  {member.role === 'CASHIER' && (
                    <button className="staff-access-action" onClick={() => openAccessEditor(member)}>
                      Access: Checkout{member.permissions?.length ? `, ${member.permissions.map((section) => section.toLowerCase()).join(', ')}` : ' only'}
                    </button>
                  )}
                  {member.role === 'ADMIN' || member.id === user.id ? (
                    <span className="staff-account-note">Administrator account</span>
                  ) : (
                    <button className="staff-status-action" onClick={() => toggleStaffStatus(member)} disabled={staffBusyId === member.id}>
                      {staffBusyId === member.id ? 'Updating…' : member.is_active ? 'Disable account' : 'Enable account'}
                    </button>
                  )}
                </article>
              ))}
              {!staffMembers.length && <div className="inventory-empty">No staff accounts found. Add your first cashier or supervisor.</div>}
            </div>
          </section>
        ) : activeNav === 'Settings' ? (
          <section className="admin-view">
            <div className="settings-layout">
              <article className="admin-card settings-card">
                <div className="admin-card-heading"><div><span>General</span><h3>Store information</h3></div></div>
                <div className="settings-form">
                  <label>Store name<input value={storeSettings.name} onChange={(event) => setStoreSettings({ ...storeSettings, name: event.target.value })} /></label>
                  <label>Business email<input value={storeSettings.email} onChange={(event) => setStoreSettings({ ...storeSettings, email: event.target.value })} /></label>
                  <label>Phone number<input value={storeSettings.phone} onChange={(event) => setStoreSettings({ ...storeSettings, phone: event.target.value })} /></label>
                  <label>Address<textarea value={storeSettings.address} onChange={(event) => setStoreSettings({ ...storeSettings, address: event.target.value })} /></label>
                </div>
                {staffError && <p className="staff-error" role="alert">{staffError}</p>}
                <button className="save-button" onClick={saveStoreSettings}>Save changes</button>
              </article>
              <article className="admin-card settings-card">
                <div className="admin-card-heading"><div><span>Preferences</span><h3>Checkout settings</h3></div></div>
                <div className="setting-row"><div><strong>Print receipts</strong><span>Print after every completed sale</span></div><button className="toggle on" aria-label="Toggle receipt printing"><span /></button></div>
                <div className="setting-row"><div><strong>Low-stock alerts</strong><span>Notify when stock reaches 10 units</span></div><button className="toggle on" aria-label="Toggle stock alerts"><span /></button></div>
                <div className="setting-row"><div><strong>Open cash drawer</strong><span>Automatically open after cash payment</span></div><button className="toggle" aria-label="Toggle cash drawer"><span /></button></div>
              </article>
            </div>
          </section>
        ) : null}
        {accessMember && (
          <div className="payment-overlay" role="dialog" aria-modal="true" aria-labelledby="access-modal-title">
            <form className="payment-modal staff-modal access-modal" onSubmit={saveCashierAccess}>
              <div className="payment-modal-heading">
                <div><span>Cashier permissions</span><h2 id="access-modal-title">{accessMember.name}</h2></div>
                <button type="button" className="modal-close" onClick={() => setAccessMember(null)} aria-label="Close">×</button>
              </div>
              <p className="access-help">Checkout is always available. Grant additional read-only areas for this cashier. Changes apply immediately; their menu refreshes at next sign-in.</p>
              <div className="permission-options">
                {[
                  ['INVENTORY', 'Inventory', 'View stock levels and product details.'],
                  ['TRANSACTIONS', 'Transactions', 'View transaction history and sales totals.'],
                ].map(([section, label, description]) => (
                  <label className="permission-option" key={section}>
                    <input
                      type="checkbox"
                      checked={accessPermissions.includes(section)}
                      onChange={() => setAccessPermissions((current) =>
                        current.includes(section)
                          ? current.filter((value) => value !== section)
                          : [...current, section]
                      )}
                    />
                    <span><strong>{label}</strong><small>{description}</small></span>
                  </label>
                ))}
              </div>
              {permissionsError && <p className="staff-error" role="alert">{permissionsError}</p>}
              <button className="payment-submit" type="submit" disabled={permissionsSubmitting}>
                {permissionsSubmitting ? 'Saving access…' : 'Save access'}
              </button>
            </form>
          </div>
        )}
        {productModalOpen && (
          <div className="payment-overlay" role="dialog" aria-modal="true" aria-labelledby="product-modal-title">
            <form className="payment-modal staff-modal" onSubmit={createProduct}>
              <div className="payment-modal-heading">
                <div><span>Inventory</span><h2 id="product-modal-title">{productIdBeingEdited ? 'Edit product' : 'Add product'}</h2></div>
                <button type="button" className="modal-close" onClick={() => { setProductModalOpen(false); setProductIdBeingEdited(''); }} aria-label="Close">×</button>
              </div>
              <div className="settings-form">
                <label>Product name<input value={newProduct.name} onChange={(event) => setNewProduct({ ...newProduct, name: event.target.value })} required maxLength={100}/></label>
                <label>SKU<input value={newProduct.sku} onChange={(event) => setNewProduct({ ...newProduct, sku: event.target.value.toUpperCase() })} required maxLength={50}/></label>
                <label>Category<input value={newProduct.category} onChange={(event) => setNewProduct({ ...newProduct, category: event.target.value })} required maxLength={50}/></label>
                <label>Unit / size<input value={newProduct.detail} onChange={(event) => setNewProduct({ ...newProduct, detail: event.target.value })} maxLength={100}/></label>
                <label>Price (KES)<input type="number" min="0.01" max="10000000" step="0.01" value={newProduct.price} onChange={(event) => setNewProduct({ ...newProduct, price: event.target.value })} required/></label>
                {!productIdBeingEdited && <label>Opening stock<input type="number" min="0" max="1000000" step="1" value={newProduct.stock} onChange={(event) => setNewProduct({ ...newProduct, stock: event.target.value })} required/></label>}
              </div>
              {inventoryError && <p className="staff-error" role="alert">{inventoryError}</p>}
              <button className="payment-submit" type="submit" disabled={productSubmitting}>
                {productSubmitting ? (productIdBeingEdited ? 'Saving product…' : 'Adding product…') : productIdBeingEdited ? 'Save changes' : 'Add product'}
              </button>
            </form>
          </div>
        )}
        {staffModalOpen && (
          <div className="payment-overlay" role="dialog" aria-modal="true" aria-labelledby="staff-modal-title">
            <form className="payment-modal staff-modal" onSubmit={createStaffAccount}>
              <div className="payment-modal-heading">
                <div><span>Team management</span><h2 id="staff-modal-title">Create staff account</h2></div>
                <button type="button" className="modal-close" onClick={() => setStaffModalOpen(false)} aria-label="Close">×</button>
              </div>
              <div className="settings-form">
                <label>Full name<input value={newStaff.name} onChange={(event) => setNewStaff({ ...newStaff, name: event.target.value })} required maxLength={100}/></label>
                <label>Email address<input type="email" value={newStaff.email} onChange={(event) => setNewStaff({ ...newStaff, email: event.target.value })} required maxLength={254}/></label>
                <label>Role
                  <select value={newStaff.role} onChange={(event) => setNewStaff({ ...newStaff, role: event.target.value })}>
                    <option value="CASHIER">Cashier</option>
                    <option value="SUPERVISOR">Supervisor</option>
                  </select>
                </label>
                <label>Temporary password<input type="password" autoComplete="new-password" value={newStaff.password} onChange={(event) => setNewStaff({ ...newStaff, password: event.target.value })} required minLength={12} maxLength={256}/></label>
              </div>
              {staffError && <p className="staff-error" role="alert">{staffError}</p>}
              <p className="password-hint">Use at least 12 characters. Share the temporary password securely.</p>
              <button className="payment-submit" type="submit" disabled={staffSubmitting}>{staffSubmitting ? 'Creating account…' : 'Create account'}</button>
            </form>
          </div>
        )}
        {heldSalesOpen && (
          <div className="payment-overlay" role="dialog" aria-modal="true" aria-labelledby="held-sales-title">
            <section className="payment-modal held-sales-modal">
              <div className="payment-modal-heading">
                <div><span>Checkout</span><h2 id="held-sales-title">Held sales</h2></div>
                <button className="modal-close" onClick={() => setHeldSalesOpen(false)} aria-label="Close held sales">×</button>
              </div>
              <p className="held-sales-help">Resume a waiting customer. Your current basket will be held automatically.</p>
              <div className="held-sales-list">
                {heldSales.map((sale, index) => {
                  const itemCount = sale.items.reduce((count, item) => count + item.quantity, 0);
                  const subtotalMinor = sale.items.reduce((sum, item) => sum + Math.round(item.price * 100) * item.quantity, 0);
                  const heldTotal = Math.round(subtotalMinor * 1.16) / 100;
                  return (
                    <article className="held-sale-card" key={sale.id}>
                      <div className="held-sale-details">
                        <strong>Waiting customer {index + 1}</strong>
                        <span>{itemCount} item{itemCount === 1 ? '' : 's'} · held {new Date(sale.heldAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                        <small>{sale.items.map((item) => `${item.quantity} × ${item.name}`).join(', ')}</small>
                      </div>
                      <div className="held-sale-actions">
                        <strong>{formatKES(heldTotal)}</strong>
                        <button onClick={() => resumeHeldSale(sale.id)}>Serve customer</button>
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          </div>
        )}
        {paymentOpen && (
          <div className="payment-overlay" role="dialog" aria-modal="true" aria-labelledby="payment-title">
            <div className="payment-modal">
              {paymentStatus === 'success' ? (
                <div className="payment-result success">
                  <div className="result-icon">✓</div>
                  <h2 id="payment-title">Payment complete</h2>
                  <p>Receipt #{receipt?.receiptNumber} has been paid successfully.</p>
                  <strong>{formatKES(receipt?.total ?? total)}</strong>
                  {receipt?.cashTendered !== null && receipt?.cashTendered !== undefined && (
                    <div className="cash-change-result">
                      <div><span>Cash received</span><strong>{formatKES(receipt.cashTendered)}</strong></div>
                      <div><span>Change</span><strong>{formatKES(receipt.change)}</strong></div>
                    </div>
                  )}
                  {receiptStoreError && <p className="field-error" role="alert">{receiptStoreError}</p>}
                  <button onClick={() => { closePayment(); setCart([]); setOrderComplete(false); setReceipt(null); }}>New sale</button>
                </div>
              ) : paymentStatus === 'failed' ? (
                <div className="payment-result failed">
                  <div className="result-icon">!</div>
                  <h2 id="payment-title">Payment not completed</h2>
                  <p>{paymentError || 'The M-Pesa payment was declined or cancelled.'}</p>
                  <button onClick={() => {
                    orderIdempotencyKey.current = crypto.randomUUID();
                    setPaymentOrderId(null);
                    setPaymentOrder(null);
                    setPaymentMayBePending(false);
                    setPaymentStatus('idle');
                    setPaymentError('');
                  }}>Send a new prompt</button>
                </div>
              ) : paymentStatus === 'processing' || paymentStatus === 'review' || paymentStatus === 'submitting' ? (
                <div className="payment-result">
                  <div className="stk-spinner" />
                  <h2 id="payment-title">
                    {paymentStatus === 'submitting'
                      ? 'Sending M-Pesa prompt'
                      : paymentStatus === 'review'
                        ? 'Verifying payment'
                        : 'Check your phone'}
                  </h2>
                  <p>{paymentStatus === 'submitting'
                    ? 'Please wait while Safaricom sends the payment request.'
                    : paymentStatus === 'review'
                      ? 'The payment needs verification. Keep this screen open and do not send another prompt.'
                      : `Approve the M-Pesa prompt sent to ${phoneNumber || 'your phone'}.`}</p>
                  <div className="payment-amount">{formatKES(paymentOrder ? paymentOrder.totalMinor / 100 : mpesaRoundedTotal)}</div>
                  {mpesaRoundingMinor !== 0 && (
                    <small>M-Pesa rounding {mpesaRoundingMinor > 0 ? 'up' : 'down'} by {formatKES(Math.abs(mpesaRoundingMinor) / 100)}</small>
                  )}
                  {paymentError && <p className="field-error" role="status">{paymentError}</p>}
                  <small>{paymentStatus === 'submitting'
                    ? 'Do not close this window or submit again.'
                    : 'This sale will complete only after Safaricom confirms payment.'}</small>
                </div>
              ) : (
                <>
                  <div className="payment-modal-heading">
                    <div>
                      <span>Payment</span>
                      <h2 id="payment-title">Complete order</h2>
                    </div>
                    {!paymentMayBePending && (
                      <button className="modal-close" onClick={closePayment} aria-label="Close payment">×</button>
                    )}
                  </div>
                  <div className="payment-methods">
                    <button disabled={paymentMayBePending} className={paymentMethod === 'mpesa' ? 'method active' : 'method'} onClick={() => { setPaymentMethod('mpesa'); setPaymentStatus('idle'); setPaymentError(''); }}>
                      <span className="mpesa-mark">M</span>
                      <div><strong>M-Pesa</strong><small>Mobile payment</small></div>
                    </button>
                    <button disabled={paymentMayBePending} className={paymentMethod === 'cash' ? 'method active' : 'method'} onClick={() => { setPaymentMethod('cash'); setPaymentStatus('idle'); setPaymentError(''); }}>
                      <span className="cash-mark">KES</span>
                      <div><strong>Cash</strong><small>Pay at register</small></div>
                    </button>
                    <button disabled={paymentMayBePending} className={paymentMethod === 'card' ? 'method active' : 'method'} onClick={() => { setPaymentMethod('card'); setPaymentStatus('idle'); setPaymentError(''); }}>
                      <span className="card-mark">▰</span>
                      <div><strong>Card</strong><small>Debit or credit</small></div>
                    </button>
                  </div>
                  {paymentMethod === 'mpesa' && (
                    <label className="phone-field">
                      <span>Customer phone number</span>
                      <div>
                        <b>+254</b>
                        <input
                          disabled={paymentMayBePending}
                          value={phoneNumber}
                          onChange={(event) => {
                            setPhoneNumber(event.target.value);
                            setPaymentStatus('idle');
                            setPaymentError('');
                          }}
                          placeholder="712 345 678"
                          inputMode="tel"
                        />
                      </div>
                    </label>
                  )}
                  {paymentMethod === 'cash' && (
                    <label className="phone-field cash-field">
                      <span>Cash amount received</span>
                      <div>
                        <b>KES</b>
                        <input
                          type="number"
                          min={total}
                          step="1"
                          value={cashTendered}
                          onChange={(event) => {
                            setCashTendered(event.target.value);
                            setPaymentError('');
                          }}
                          placeholder={String(total)}
                        />
                      </div>
                      {cashTendered && Number(cashTendered) >= total && (
                        <small className="cash-change-preview">Change: {formatKES(Number(cashTendered) - total)}</small>
                      )}
                    </label>
                  )}
                  {paymentError && <p className="field-error" role="alert">{paymentError}</p>}
                  <div className="payment-total">
                    <span>Total to pay</span>
                    <strong>{formatKES(displayedPaymentTotal)}</strong>
                  </div>
                  {paymentMethod === 'mpesa' && mpesaRoundingMinor !== 0 && (
                    <small className="mpesa-rounding-note">
                      Rounded {mpesaRoundingMinor > 0 ? 'up' : 'down'} by {formatKES(Math.abs(mpesaRoundingMinor) / 100)}
                    </small>
                  )}
                  <button className="payment-submit" onClick={paymentMethod === 'cash' || paymentMethod === 'card' ? confirmPayment : submitPayment}>
                    {paymentMethod === 'mpesa'
                      ? paymentMayBePending ? 'Check same payment' : 'Send payment prompt'
                      : `Confirm ${paymentMethod === 'cash' ? 'cash' : 'card'} payment`}
                  </button>
                </>
              )}
            </div>
          </div>
        )}
        {receipt && (
          <section className="receipt-print" aria-label="Printable sales receipt">
            <header className="receipt-header">
              <div className="receipt-logo" aria-hidden="true">+</div>
              <h1>{receiptStore.name || 'Smart POS'}</h1>
              <p className="receipt-document-title">SUPERMARKET SALES RECEIPT</p>
              {receiptStore.address && <p>{receiptStore.address}</p>}
              {receiptStore.phone && <p>{receiptStore.phone}</p>}
              {receiptStore.email && <p>{receiptStore.email}</p>}
            </header>
            <hr />
            <div className="receipt-meta">
              <div><span>Receipt No.</span><strong>#{receipt.receiptNumber}</strong></div>
              <div><span>Date / time</span><strong>{new Date(receipt.createdAt).toLocaleString('en-KE')}</strong></div>
              <div><span>Cashier</span><strong>{receipt.cashier}</strong></div>
            </div>
            <hr />
            <div className="receipt-section-title">ITEMS SOLD</div>
            <div className="receipt-items-heading">
              <span>QTY</span><span>DESCRIPTION</span><span>AMOUNT</span>
            </div>
            <div className="receipt-items">
              {receipt.items.map((item, index) => (
                <div className="receipt-item" key={`${item.name}-${index}`}>
                  <span className="receipt-item-quantity">{item.quantity}</span>
                  <span className="receipt-item-description">{item.name}<small>@ {formatKES(item.unitPriceMinor / 100)} each</small></span>
                  <strong>{formatKES(item.lineTotalMinor / 100)}</strong>
                </div>
              ))}
            </div>
            <hr />
            <div className="receipt-totals">
              <div><span>Subtotal</span><strong>{formatKES(receipt.subtotal)}</strong></div>
              <div><span>Tax (16%)</span><strong>{formatKES(receipt.tax)}</strong></div>
              {receipt.roundingMinor !== 0 && (
                <div><span>M-Pesa rounding</span><strong>{receipt.roundingMinor > 0 ? '+' : '−'}{formatKES(Math.abs(receipt.roundingMinor) / 100)}</strong></div>
              )}
              <div className="receipt-grand-total"><span>Total</span><strong>{formatKES(receipt.total)}</strong></div>
            </div>
            <hr />
            <div className="receipt-meta">
              <div><span>Payment</span><strong>{receipt.paymentMethod === 'MPESA' ? 'M-Pesa' : receipt.paymentMethod === 'CARD' ? 'Card' : 'Cash'}</strong></div>
              {receipt.phoneNumber && <div><span>Phone</span><strong>{receipt.phoneNumber}</strong></div>}
              {receipt.mpesaReceipt && <div><span>M-Pesa receipt</span><strong>{receipt.mpesaReceipt}</strong></div>}
              {receipt.cashTendered !== null && (
                <>
                  <div><span>Cash received</span><strong>{formatKES(receipt.cashTendered)}</strong></div>
                  <div><span>Change</span><strong>{formatKES(receipt.change)}</strong></div>
                </>
              )}
            </div>
            <footer className="receipt-footer">
              <strong>THANK YOU FOR SHOPPING WITH US</strong>
              <span>Please keep this receipt for your records.</span>
            </footer>
          </section>
        )}
      </main>
    </div>
  );
}

export default App;