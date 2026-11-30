/**
 * @fileoverview Admin wallet hook — data loading and business logic.
 *
 * Encapsulates customer loading and credit authorization so the page stays a
 * thin composition root. Refunds are not issued here: they settle through the
 * request's refund endpoint, which credits the wallet share and records the
 * PayPal share in one transaction.
 */

"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

import { CustomerApiError, customerApi } from "@/lib/customerApiClient";
import {
  getCustomersWithWallets,
  type AdminCustomer,
} from "@/features/admin/client/customersClient";

export interface AdminWalletState {
  customers: AdminCustomer[];
  loading: boolean;
  search: string;
  selectedCustomer: AdminCustomer | null;
  amount: string;
  description: string;
  adding: boolean;
  successMessage: string;
  errorMessage: string;
}

export interface AdminWalletActions {
  setSearch: (value: string) => void;
  setSelectedCustomer: (customer: AdminCustomer | null) => void;
  setAmount: (value: string) => void;
  setDescription: (value: string) => void;
  handleAddCredits: () => Promise<void>;
  clearMessages: () => void;
}

export function useAdminWallet(): AdminWalletState & AdminWalletActions {
  const [customers, setCustomers] = useState<AdminCustomer[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [selectedCustomer, setSelectedCustomer] =
    useState<AdminCustomer | null>(null);
  const [amount, setAmount] = useState("");
  const [description, setDescription] = useState("");
  const [adding, setAdding] = useState(false);
  const [successMessage, setSuccessMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");

  // Load customers on mount
  useEffect(() => {
    async function loadCustomers() {
      try {
        setLoading(true);
        const customerData = await getCustomersWithWallets();
        setCustomers(customerData);
      } catch (error) {
        console.error("[AdminWallet] Failed to load customers:", error);
        setErrorMessage("Unable to load customers.");
      } finally {
        setLoading(false);
      }
    }
    loadCustomers();
  }, []);

  const handleAddCredits = useCallback(async () => {
    if (!selectedCustomer) {
      toast.warning("Select a customer first.");
      return;
    }

    const numericAmount = Number(amount);
    if (!amount || Number.isNaN(numericAmount) || numericAmount <= 0) {
      toast.warning("Enter a valid amount.");
      return;
    }

    setAdding(true);
    setErrorMessage("");
    setSuccessMessage("");

    const postCredit = (force: boolean) =>
      customerApi<{
        success: boolean;
        warning?: string;
      }>("/api/admin/wallet/credit", {
        method: "POST",
        body: {
          customerId: selectedCustomer.id,
          amount: numericAmount,
          description: description.trim() || "Admin credit",
          ...(force ? { force: true } : {}),
        },
      });

    const applyResult = async (response: {
      success: boolean;
      warning?: string;
    }) => {
      if (response.success) {
        setSuccessMessage(
          `$${numericAmount.toFixed(2)} credited to ${selectedCustomer.displayName}.`
        );
        // The route warns when a forced credit lands while the customer still
        // has a refund pending: the credit is unlinked, so completing that
        // refund later would credit the wallet a second time. The admin
        // already acknowledged that to get here — the toast repeats it so it
        // is visible next to the success message too.
        if (response.warning) {
          toast.warning(response.warning);
        }
        setAmount("");
        setDescription("");
        // Refresh customer list to show updated balance
        const updated = await getCustomersWithWallets();
        setCustomers(updated);
      } else {
        setErrorMessage("Operation failed. Please try again.");
      }
    };

    const reportError = (error: unknown) => {
      console.error("[AdminWallet] Failed to add credits:", error);
      // Surface the route's own validation message (e.g. the credit limit)
      // instead of a generic failure — but only for typed API errors.
      setErrorMessage(
        error instanceof CustomerApiError && error.message
          ? error.message
          : "Could not complete the transaction."
      );
    };

    try {
      await applyResult(await postCredit(false));
    } catch (error) {
      if (
        error instanceof CustomerApiError &&
        error.code === "PENDING_REFUND_ACK_REQUIRED"
      ) {
        // The route refuses a credit while a refund is pending unless the
        // admin explicitly accepts that completing the refund will credit the
        // wallet a second time. The browser dialog is the acknowledgement —
        // declining issues nothing, accepting re-sends with force: true and
        // the audit row records it.
        if (window.confirm(error.message)) {
          try {
            await applyResult(await postCredit(true));
          } catch (retryError) {
            reportError(retryError);
          }
        } else {
          setErrorMessage("Credit not issued.");
        }
      } else {
        reportError(error);
      }
    } finally {
      setAdding(false);
    }
  }, [selectedCustomer, amount, description]);

  const clearMessages = useCallback(() => {
    setSuccessMessage("");
    setErrorMessage("");
  }, []);

  return {
    customers,
    loading,
    search,
    selectedCustomer,
    amount,
    description,
    adding,
    successMessage,
    errorMessage,
    setSearch,
    setSelectedCustomer,
    setAmount,
    setDescription,
    handleAddCredits,
    clearMessages,
  };
}
