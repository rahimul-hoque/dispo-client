"use client";

import { useState, useEffect, useRef, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import useSWR from "swr";
import { fetcher } from "@/lib/fetcher";
import { authClient } from "@/lib/auth-client";
import { toast, Spinner } from "@heroui/react";
import { useDeviceAvailability } from "@/lib/use-device-availability";
import { DeviceUnavailableBanner, unavailableLabel } from "@/components/device-unavailable-banner";
import { CircleCheck, Hourglass, TriangleExclamation, CreditCard, ShieldCheck, Minus, Plus } from "@gravity-ui/icons";

const PAYSTATION_MIN_AMOUNT = 10;

const STATUS_CONFIG = {
  payment_pending: { icon: Hourglass, label: "Waiting for payment…", color: "text-warning", spin: true },
  pending: { icon: Hourglass, label: "Waiting for the machine…", color: "text-on-surface-variant", spin: true },
  dispensing: { icon: Spinner, label: "Dispensing your order…", color: "text-primary", spin: true },
  completed: { icon: CircleCheck, label: "Order complete!", color: "text-primary", spin: false },
  failed: { icon: TriangleExclamation, label: "Something went wrong", color: "text-error", spin: false },
  cancelled: { icon: TriangleExclamation, label: "Order cancelled", color: "text-error", spin: false },
};

const FAILURE_MESSAGES = {
  timeout: "The machine didn't respond in time.",
  payment_cancelled: "The payment was cancelled. You weren't charged.",
  payment_failed: "The payment didn't go through. You weren't charged.",
  payment_init_failed: "Couldn't start the payment. You weren't charged.",
};

function OrderStatusTracker({ orderId }) {
  const router = useRouter();

  const { data: order } = useSWR(
    orderId ? `/api/proxy/orders/${orderId}` : null,
    fetcher,
    {
      refreshInterval: (latestData) => {
        if (!latestData) return 3000;
        return latestData.status === "completed" || latestData.status === "failed" || latestData.status === "cancelled"
          ? 0
          : 2500;
      },
    }
  );

  const status = order?.status || "pending";
  const cfg = STATUS_CONFIG[status] || STATUS_CONFIG.pending;
  const Icon = cfg.icon;
  const targetDevice = order?.deviceId;

  const items = Array.isArray(order?.items) ? order.items : [];
  const totalUnits = items.reduce((s, i) => s + (i.qty || 0), 0);
  const dispensedUnits = items.reduce((s, i) => s + (i.dispensedQty || 0), 0);

  return (
    <main className="flex min-h-[calc(100vh-73px)] flex-col items-center justify-center px-6 text-center">
      <div className="mb-4">
        {cfg.spin ? (
          <Spinner size="lg" color="primary" />
        ) : (
          <Icon className={`h-10 w-10 ${cfg.color}`} />
        )}
      </div>

      <h1 className="font-headline-lg text-headline-lg text-on-surface">{cfg.label}</h1>

      <p className="font-body-md text-body-md text-on-surface-variant mt-1 max-w-xs">
        Order #{orderId ? String(orderId).slice(-6) : "…"} — ৳{order?.total ?? "…"}
      </p>

      {order?.payment?.status && (
        <span className="mt-2 inline-flex items-center gap-1 rounded-full bg-surface-container-high px-3 py-1 font-label-sm text-label-sm text-on-surface-variant">
          Payment: <strong className="uppercase text-primary">{order.payment.status}</strong>
          {(order.payment.method || order.payment.card_type) && ` via ${order.payment.method || order.payment.card_type}`}
        </span>
      )}

      {status === "pending" && (
        <p className="font-body-sm text-body-sm text-on-surface-variant mt-2 max-w-xs">
          Payment confirmed! Your items will dispense automatically next.
        </p>
      )}

      {status === "dispensing" && totalUnits > 0 && (
        <p className="font-body-sm text-body-sm text-on-surface-variant mt-2">
          {dispensedUnits} of {totalUnits} item{totalUnits !== 1 ? "s" : ""} dispensed
        </p>
      )}

      {(status === "failed" || status === "cancelled") && (
        <p className="font-body-sm text-body-sm text-error mt-2 max-w-xs">
          {order?.payment?.refundRequired
            ? "You were charged but the item wasn't dispensed. Your payment will be refunded."
            : FAILURE_MESSAGES[order?.failureReason] || "Order could not be fulfilled."}
        </p>
      )}

      {status === "completed" && (
        <button
          onClick={() => router.push(targetDevice ? `/shop/browse?device=${targetDevice}` : "/shop")}
          className="mt-6 rounded-full bg-primary-container px-6 py-2.5 font-label-lg text-label-lg text-on-primary cursor-pointer hover:opacity-90 transition-opacity"
        >
          Continue browsing
        </button>
      )}

      {(status === "failed" || status === "cancelled") && (
        <div className="mt-6 flex flex-col sm:flex-row items-center gap-3">
          <button
            onClick={() => router.push(targetDevice ? `/shop/browse?device=${targetDevice}` : "/shop")}
            className="w-full sm:w-auto rounded-full bg-primary-container px-6 py-2.5 font-label-lg text-label-lg text-on-primary cursor-pointer hover:opacity-90 transition-opacity"
          >
            Try again
          </button>
        </div>
      )}
    </main>
  );
}

function CheckoutContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const orderIdParam = searchParams.get("orderId");
  const paymentParam = searchParams.get("payment");
  const productIdParam = searchParams.get("product");

  // One product per order (there's no cart): ?product=<id> picks it, and
  // the customer only chooses how many.
  const { data: productData, isLoading: productLoading } = useSWR(
    productIdParam && !orderIdParam ? `/api/proxy/products/${productIdParam}` : null,
    fetcher
  );
  const product = productData && !productData.error ? productData : null;
  const deviceId = product?.deviceId || null;
  const [qty, setQty] = useState(1);
  const maxQty = Math.max(1, product?.stock || 1);
  const total = product ? product.price * qty : 0;

  const [isPlacing, setIsPlacing] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState("paystation"); // 'paystation' or 'test'
  const [confirmedOrder, setConfirmedOrder] = useState(null);
  // Free test dispensing is for machine owners and admins testing hardware.
  // The server enforces this too (owners only on their own machines).
  const { data: session } = authClient.useSession();
  const canTestCheckout = ["owner", "admin"].includes(session?.user?.role);

  // Back from PayStation (any outcome) or a test order placed: show the
  // order's live status, including "payment cancelled" / "refund".
  const activeOrderId = orderIdParam || confirmedOrder?._id;

  const { available, code: unavailableCode, message: unavailableMessage } = useDeviceAvailability(
    product && !activeOrderId ? deviceId : null
  );

  const handledPaymentRef = useRef(false);

  useEffect(() => {
    if (!paymentParam || handledPaymentRef.current) return;
    handledPaymentRef.current = true;

    // The customer left PayStation without paying: cancel that order now so
    // its items go back on sale (the server double-checks with PayStation
    // first, so a payment that did go through is never cancelled).
    if ((paymentParam === "failed" || paymentParam === "cancelled") && orderIdParam) {
      fetch(`/api/proxy/orders/${orderIdParam}/cancel-payment`, { method: "POST" }).catch(() => {});
    }

    if (paymentParam === "refund") {
      toast.danger("Payment arrived too late", {
        description: "This order had already expired, so nothing will be dispensed. Your payment will be refunded.",
      });
    } else if (paymentParam === "failed") {
      toast.danger("Payment Failed", {
        description: "Your transaction was not completed. You weren't charged.",
      });
    } else if (paymentParam === "cancelled") {
      toast.warning("Payment Cancelled", {
        description: "You cancelled the payment. You weren't charged.",
      });
    } else if (paymentParam === "pending") {
      toast("Confirming your payment…", {
        description: "This usually takes a few seconds. Please don't pay again.",
      });
    } else if (paymentParam === "success") {
      toast.success("Payment Received!", {
        description: "Your order is being sent to the machine.",
      });
    }
  }, [paymentParam, orderIdParam]);

  const belowMinimum = paymentMethod === "paystation" && total < PAYSTATION_MIN_AMOUNT;

  const placeOrder = async () => {
    if (!product || !available || belowMinimum) return;
    setIsPlacing(true);
    try {
      const res = await fetch("/api/proxy/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          deviceId,
          items: [{ slotNumber: product.slotNumber, qty }],
          paymentMethod,
        }),
      });
      const result = await res.json();
      if (!res.ok) {
        toast.danger("Couldn't place order", { description: result.error || "Please try again." });
        return;
      }

      if (result.paymentUrl) {
        // Redirect to the PayStation payment page (bKash / Nagad / Cards)
        window.location.href = result.paymentUrl;
        return;
      }

      // Test checkout flow (immediate tracking)
      setConfirmedOrder(result);
    } catch (error) {
      console.error(error);
      toast.danger("Couldn't place order", { description: "Something went wrong." });
    } finally {
      setIsPlacing(false);
    }
  };

  if (activeOrderId) {
    return (
      <OrderStatusTracker orderId={activeOrderId} />
    );
  }

  if (productLoading) {
    return (
      <div className="flex min-h-[calc(100vh-73px)] items-center justify-center">
        <Spinner size="lg" color="primary" />
      </div>
    );
  }

  if (!product) {
    return (
      <main className="flex min-h-[calc(100vh-73px)] flex-col items-center justify-center px-6 text-center">
        <p className="font-body-md text-body-md text-on-surface-variant mb-4">Pick a product to buy.</p>
        <button
          onClick={() => router.push("/shop")}
          className="rounded-full bg-primary-container px-6 py-2.5 font-label-lg text-label-lg text-on-primary cursor-pointer hover:opacity-90 transition-opacity"
        >
          Find products
        </button>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-md px-6 py-8">
      <h1 className="font-headline-lg text-headline-lg text-on-surface mb-2">Checkout</h1>
      
      {/* Product + quantity */}
      <div className="flex flex-col gap-2.5 mb-6 rounded-2xl bg-surface-container-low p-4">
        <div className="flex items-center justify-between gap-3 font-body-md text-body-md text-on-surface">
          <div className="min-w-0">
            <p className="font-semibold truncate">{product.name}</p>
            <p className="font-body-sm text-body-sm text-on-surface-variant">৳{product.price} each</p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setQty((q) => Math.max(1, q - 1))}
              disabled={qty <= 1}
              aria-label="Decrease quantity"
              className="flex h-8 w-8 items-center justify-center rounded-full bg-surface text-on-surface cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <Minus className="h-3.5 w-3.5" />
            </button>
            <span className="w-6 text-center font-semibold">{qty}</span>
            <button
              type="button"
              onClick={() => setQty((q) => Math.min(maxQty, q + 1))}
              disabled={qty >= maxQty}
              aria-label="Increase quantity"
              className="flex h-8 w-8 items-center justify-center rounded-full bg-surface text-on-surface cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <div className="flex items-center justify-between border-t border-surface-container-high pt-3 mt-1">
          <span className="font-headline-sm text-headline-sm text-on-surface">Total</span>
          <span className="font-headline-lg text-headline-lg text-primary">৳{total}</span>
        </div>
      </div>

      {/* Payment Method Selector */}
      <div className="mb-6">
        <label className="font-label-lg text-label-lg text-on-surface mb-3 block">
          Select Payment Method
        </label>
        
        <div className="flex flex-col gap-3">
          {/* PayStation (bKash, Nagad, Cards) */}
          <div
            onClick={() => setPaymentMethod("paystation")}
            className={`flex items-start gap-3 rounded-2xl border p-4 cursor-pointer transition-all ${
              paymentMethod === "paystation"
                ? "border-primary bg-primary/5 shadow-sm"
                : "border-surface-container-high bg-surface-container-lowest"
            }`}
          >
            <input
              type="radio"
              name="payment"
              checked={paymentMethod === "paystation"}
              onChange={() => setPaymentMethod("paystation")}
              className="mt-1 h-4 w-4 text-primary cursor-pointer"
            />
            <div className="flex-1">
              <div className="flex items-center justify-between">
                <span className="font-body-md font-semibold text-on-surface">
                  Online Payment
                </span>
                <span className="flex items-center gap-1 font-label-sm text-label-sm text-emerald-600 bg-emerald-50 dark:bg-emerald-950/40 px-2 py-0.5 rounded-full">
                  <ShieldCheck className="h-3.5 w-3.5" /> SSL Secured
                </span>
              </div>
              <p className="font-body-sm text-body-sm text-on-surface-variant mt-1">
                Pay with <strong>bKash</strong>, <strong>Nagad</strong>, <strong>Rocket</strong>, or <strong>Cards</strong> via PayStation.
              </p>
              {total < PAYSTATION_MIN_AMOUNT && (
                <p className="font-body-sm text-body-sm text-error mt-1">
                  Minimum ৳{PAYSTATION_MIN_AMOUNT} for online payment. Increase the quantity to continue.
                </p>
              )}
            </div>
          </div>

          {/* Test Checkout Option (owners/admins only) */}
          {canTestCheckout && (
          <div
            onClick={() => setPaymentMethod("test")}
            className={`flex items-start gap-3 rounded-2xl border p-4 cursor-pointer transition-all ${
              paymentMethod === "test"
                ? "border-primary bg-primary/5 shadow-sm"
                : "border-surface-container-high bg-surface-container-lowest"
            }`}
          >
            <input
              type="radio"
              name="payment"
              checked={paymentMethod === "test"}
              onChange={() => setPaymentMethod("test")}
              className="mt-1 h-4 w-4 text-primary cursor-pointer"
            />
            <div>
              <span className="font-body-md font-semibold text-on-surface">
                Instant Test Checkout (Bypass Payment)
              </span>
              <p className="font-body-sm text-body-sm text-on-surface-variant mt-1">
                Direct dispense without opening gateway. For rapid hardware testing.
              </p>
            </div>
          </div>
          )}
        </div>
      </div>

      {!available && (
        <DeviceUnavailableBanner code={unavailableCode} message={unavailableMessage} className="mb-4" />
      )}

      <button
        onClick={placeOrder}
        disabled={isPlacing || !available || belowMinimum || product.stock < 1}
        className="flex w-full items-center justify-center gap-2 rounded-full bg-primary-container px-5 py-3.5 font-label-lg text-label-lg text-on-primary disabled:opacity-70 disabled:cursor-not-allowed cursor-pointer hover:opacity-90 transition-opacity shadow-md"
      >
        {isPlacing ? (
          <>
            <Spinner size="sm" color="current" />
            <span>Processing…</span>
          </>
        ) : (
          <>
            <CreditCard className="h-5 w-5" />
            <span>
              {available
                ? paymentMethod === "paystation"
                  ? `Pay ৳${total} & Dispense`
                  : `Test Dispense (৳${total})`
                : unavailableLabel(unavailableCode)}
            </span>
          </>
        )}
      </button>
    </main>
  );
}

export default function CheckoutPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[calc(100vh-73px)] items-center justify-center">
          <Spinner size="lg" color="primary" />
        </div>
      }
    >
      <CheckoutContent />
    </Suspense>
  );
}
