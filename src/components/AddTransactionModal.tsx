/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef } from 'react';
import { X, Loader2, AlertCircle, Check } from 'lucide-react';
import { Account, CurrencyCode, PaymentMode, SUPPORTED_CURRENCIES, Transaction, TransactionType, UserProfile } from '../types/finance';
import { CategoryItem } from '../services/storageService';
import { formatCurrency, getCachedRates } from '../services/currencyService';
import { DynamicIcon } from './IconAndColorPicker';

function getLocalTodayDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

interface AddTransactionModalProps {
  isOpen: boolean;
  onClose: () => void;
  profile: UserProfile;
  accounts: Account[];
  categories: CategoryItem[];
  onAddTransaction: (tx: Omit<Transaction, 'id' | 'createdAt'>) => Promise<void | boolean> | void;
  onOpenCreateAccount: () => void;
}

export const AddTransactionModal: React.FC<AddTransactionModalProps> = ({
  isOpen,
  onClose,
  profile,
  accounts,
  categories,
  onAddTransaction,
  onOpenCreateAccount,
}) => {
  const prefCurrency = profile.preferredCurrency;
  const rates = getCachedRates().rates;

  const getDefaultCategory = (type: TransactionType) => {
    const targetType = type === 'income' ? 'income' : 'expense';
    return (
      categories.find((c) => c.type === targetType && c.isDefault)?.name ||
      categories.find((c) => c.type === targetType)?.name ||
      (targetType === 'income' ? 'Salary' : 'Food & Dining')
    );
  };

  const [formType, setFormType] = useState<TransactionType>('expense');
  const [formAmount, setFormAmount] = useState('');
  const [formCurrency, setFormCurrency] = useState<CurrencyCode>(accounts[0]?.currency || prefCurrency);
  const [formDescription, setFormDescription] = useState('');
  const [formCategory, setFormCategory] = useState(() => getDefaultCategory('expense'));
  const [formAccountId, setFormAccountId] = useState(accounts[0]?.id || '');
  const [formToAccountId, setFormToAccountId] = useState(accounts[1]?.id || accounts[0]?.id || '');
  const [formPaymentMode, setFormPaymentMode] = useState<PaymentMode>('UPI');
  const [formDate, setFormDate] = useState(() => getLocalTodayDate());
  const [formNotes, setFormNotes] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const wasOpenRef = useRef(false);
  const amountInputRef = useRef<HTMLInputElement | null>(null);

  // Always open with a completely fresh empty form and 1st (#1) account selected by default
  useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      const firstAccount = accounts[0];
      const secondAccount = accounts[1];
      setFormType('expense');
      setFormAmount('');
      setFormDescription('');
      setFormCategory(getDefaultCategory('expense'));
      setFormAccountId(firstAccount?.id || '');
      setFormToAccountId(secondAccount?.id || firstAccount?.id || '');
      setFormCurrency(firstAccount?.currency || prefCurrency);
      setFormPaymentMode('UPI');
      setFormDate(getLocalTodayDate());
      setFormNotes('');
      setErrorMessage(null);
      setIsSaving(false);

      window.setTimeout(() => {
        amountInputRef.current?.focus();
      }, 40);
    }
    wasOpenRef.current = isOpen;
  }, [isOpen, accounts, categories, prefCurrency]);

  if (!isOpen) return null;

  const paymentModes: PaymentMode[] = [
    'UPI',
    'Credit Card',
    'Debit Card',
    'Net Banking',
    'Cash',
    'Wallet',
    'Other',
  ];

  const relevantCategories = categories.filter(
    (c) => formType === 'expense' ? c.type === 'expense' : c.type === 'income'
  );

  const selectedCatObj = categories.find((c) => c.name === formCategory);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    const amt = parseFloat(formAmount);
    if (!amt || isNaN(amt) || amt <= 0) {
      setErrorMessage('Please enter a valid amount.');
      return;
    }

    if (accounts.length === 0) {
      setErrorMessage('Please create at least one account before recording a transaction.');
      onOpenCreateAccount();
      return;
    }

    if (formType === 'transfer') {
      if (!formToAccountId) {
        setErrorMessage('Please select a destination account for the transfer.');
        return;
      }
      if (formToAccountId === formAccountId) {
        setErrorMessage('Source and destination accounts must be different.');
        return;
      }
    }

    setIsSaving(true);
    try {
      const resolvedCategory = formType === 'transfer' ? 'Transfer' : formCategory;
      const payload: Omit<Transaction, 'id' | 'createdAt'> = {
        type: formType,
        amount: amt,
        currency: formCurrency,
        description: formDescription.trim() || resolvedCategory,
        category: resolvedCategory,
        accountId: formAccountId || accounts[0].id,
        paymentMode: formPaymentMode,
        date: formDate,
        notes: formNotes.trim(),
        tags: [formType, resolvedCategory],
        exchangeRateAtTransaction: rates[formCurrency] || 1,
        rateDate: formDate,
        rateSource: 'FixFly Reserve Engine',
      };
      if (formType === 'transfer' && formToAccountId) {
        payload.toAccountId = formToAccountId;
      }

      await onAddTransaction(payload);
      onClose();
    } catch (err: any) {
      console.error('Failed to save transaction:', err);
      setErrorMessage(err?.message || 'Failed to save transaction. Please try again.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-2xs animate-in fade-in">
      <div className="bg-white dark:bg-slate-900 rounded-3xl w-full max-w-sm p-6 shadow-2xl border border-slate-100 dark:border-slate-800 max-h-[90vh] overflow-y-auto space-y-4 text-slate-900 dark:text-white">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
          <h3 className="text-base font-extrabold text-[#0B1528] dark:text-white">Record Entry</h3>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        {errorMessage && (
          <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{errorMessage}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3.5">
          {/* Type Switcher */}
          <div className="bg-[#EEF2F6] dark:bg-slate-800 p-1 rounded-xl flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
            {(['expense', 'income', 'transfer'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => {
                  setFormType(t);
                  const targetType = t === 'income' ? 'income' : 'expense';
                  const defaultMatch = categories.find((c) => c.type === targetType && c.isDefault);
                  const firstMatch = defaultMatch || categories.find((c) => c.type === targetType);
                  if (firstMatch) setFormCategory(firstMatch.name);
                }}
                className={`flex-1 py-1.5 px-2 text-center rounded-lg transition cursor-pointer capitalize ${
                  formType === t
                    ? t === 'income'
                      ? 'bg-emerald-500 text-white font-bold shadow-xs'
                      : t === 'transfer'
                      ? 'bg-blue-600 text-white font-bold shadow-xs'
                      : 'bg-rose-500 text-white font-bold shadow-xs'
                    : 'hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                {t}
              </button>
            ))}
          </div>

          {/* Amount and Currency */}
          <div className="grid grid-cols-3 gap-2">
            <div className="col-span-2">
              <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">Amount *</label>
              <input
                ref={amountInputRef}
                type="number"
                step="any"
                required
                autoFocus
                placeholder="0.00"
                value={formAmount}
                onChange={(e) => setFormAmount(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-lg font-mono-numbers font-extrabold text-slate-900 dark:text-white focus:outline-none focus:border-blue-500"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">Currency</label>
              <select
                value={formCurrency}
                onChange={(e) => setFormCurrency(e.target.value as CurrencyCode)}
                className="w-full px-2 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-bold text-slate-800 dark:text-white cursor-pointer"
              >
                {SUPPORTED_CURRENCIES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.code} ({c.symbol})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Description (Optional) */}
          <div>
            <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
              Description / Merchant (Optional)
            </label>
            <input
              type="text"
              placeholder="e.g. Starbucks, Groceries, Client Salary (Optional)"
              value={formDescription}
              onChange={(e) => setFormDescription(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-blue-500"
            />
          </div>

          {/* Category with icon & color preview */}
          {formType !== 'transfer' && (
            <div>
              <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">Category</label>
              <div className="flex items-center gap-2">
                {selectedCatObj && (
                  <div
                    className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0 shadow-2xs"
                    style={{ backgroundColor: selectedCatObj.color || '#2563EB', color: '#FFFFFF' }}
                  >
                    <DynamicIcon name={selectedCatObj.icon || 'Tag'} className="w-4 h-4" />
                  </div>
                )}
                <select
                  value={formCategory}
                  onChange={(e) => setFormCategory(e.target.value)}
                  className="flex-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-800 dark:text-white cursor-pointer"
                >
                  {(relevantCategories.length > 0 ? relevantCategories : categories).map((c) => (
                    <option key={c.id} value={c.name}>
                      {c.name} {c.isDefault ? '· (Default)' : ''}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {/* Redesigned Account Selection UI */}
          {accounts.length === 0 ? (
            <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/40 text-xs text-amber-800 dark:text-amber-300 space-y-1">
              <span className="font-bold block">No accounts created yet!</span>
              <button
                type="button"
                onClick={onOpenCreateAccount}
                className="text-blue-600 dark:text-blue-400 font-bold underline"
              >
                + Create an account first
              </button>
            </div>
          ) : formType === 'transfer' ? (
            <div className="space-y-3.5 pt-1">
              {/* Transfer: From Source Account */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-[11px] font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1">
                    <span>From Account (Source)</span>
                    <span className="text-rose-500">*</span>
                  </label>
                  <span className="text-[10px] text-slate-400 font-medium">Debited</span>
                </div>
                <div className="flex gap-2 overflow-x-auto pb-1.5 pt-0.5 no-scrollbar">
                  {accounts.map((acc) => {
                    const isSelected = formAccountId === acc.id;
                    return (
                      <button
                        key={acc.id}
                        type="button"
                        onClick={() => {
                          setFormAccountId(acc.id);
                          setFormCurrency(acc.currency);
                          if (formToAccountId === acc.id) {
                            const next = accounts.find((a) => a.id !== acc.id);
                            if (next) setFormToAccountId(next.id);
                          }
                        }}
                        className={`flex-shrink-0 w-36 sm:w-40 p-2.5 rounded-xl border text-left transition-all cursor-pointer relative ${
                          isSelected
                            ? 'border-blue-500 bg-blue-50/80 dark:bg-blue-950/40 text-blue-900 dark:text-blue-100 shadow-xs ring-2 ring-blue-500/30'
                            : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {isSelected && (
                          <div className="absolute top-2 right-2 w-4 h-4 rounded-full bg-blue-600 text-white flex items-center justify-center">
                            <Check className="w-2.5 h-2.5 stroke-[3]" />
                          </div>
                        )}
                        <div className="flex items-center gap-2 mb-1.5">
                          <div
                            className="w-6 h-6 rounded-lg flex items-center justify-center shrink-0 shadow-2xs"
                            style={{ backgroundColor: acc.color || '#3B82F6', color: '#FFFFFF' }}
                          >
                            <DynamicIcon name={acc.icon || 'Landmark'} className="w-3.5 h-3.5 text-white" />
                          </div>
                          <span className="text-xs font-bold truncate max-w-[85px] leading-tight">
                            {acc.name}
                          </span>
                        </div>
                        <div className="text-[11px] font-mono font-bold text-slate-900 dark:text-white truncate">
                          {formatCurrency(acc.balance, acc.currency)}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Transfer: To Destination Account */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-[11px] font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1">
                    <span>To Account (Destination)</span>
                    <span className="text-emerald-500">*</span>
                  </label>
                  <span className="text-[10px] text-emerald-600 dark:text-emerald-400 font-semibold">Credited</span>
                </div>
                <div className="flex gap-2 overflow-x-auto pb-1.5 pt-0.5 no-scrollbar">
                  {accounts.map((acc) => {
                    const isSelected = formToAccountId === acc.id;
                    const isSameAsSource = formAccountId === acc.id;
                    return (
                      <button
                        key={acc.id}
                        type="button"
                        disabled={isSameAsSource}
                        onClick={() => setFormToAccountId(acc.id)}
                        className={`flex-shrink-0 w-36 sm:w-40 p-2.5 rounded-xl border text-left transition-all relative ${
                          isSameAsSource
                            ? 'opacity-35 cursor-not-allowed border-dashed border-slate-300 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50'
                            : isSelected
                            ? 'border-emerald-500 bg-emerald-50/80 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-100 shadow-xs ring-2 ring-emerald-500/30 cursor-pointer'
                            : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700 text-slate-700 dark:text-slate-300 cursor-pointer'
                        }`}
                      >
                        {isSelected && !isSameAsSource && (
                          <div className="absolute top-2 right-2 w-4 h-4 rounded-full bg-emerald-600 text-white flex items-center justify-center">
                            <Check className="w-2.5 h-2.5 stroke-[3]" />
                          </div>
                        )}
                        <div className="flex items-center gap-2 mb-1.5">
                          <div
                            className="w-6 h-6 rounded-lg flex items-center justify-center shrink-0 shadow-2xs"
                            style={{ backgroundColor: acc.color || '#10B981', color: '#FFFFFF' }}
                          >
                            <DynamicIcon name={acc.icon || 'Landmark'} className="w-3.5 h-3.5 text-white" />
                          </div>
                          <span className="text-xs font-bold truncate max-w-[85px] leading-tight">
                            {acc.name}
                          </span>
                        </div>
                        <div className="text-[11px] font-mono font-bold text-slate-900 dark:text-white truncate">
                          {formatCurrency(acc.balance, acc.currency)}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-3 pt-1">
              {/* Income / Expense: Select Account */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-[11px] font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1">
                    <span>Account</span>
                    <span className="text-blue-500">*</span>
                  </label>
                  <span className="text-[10px] text-slate-400 font-medium">{accounts.length} available</span>
                </div>

                <div className="flex gap-2 overflow-x-auto pb-1.5 pt-0.5 no-scrollbar">
                  {accounts.map((acc, idx) => {
                    const isSelected = formAccountId === acc.id;
                    return (
                      <button
                        key={acc.id}
                        type="button"
                        onClick={() => {
                          setFormAccountId(acc.id);
                          setFormCurrency(acc.currency);
                        }}
                        className={`flex-shrink-0 w-36 sm:w-40 p-2.5 rounded-xl border text-left transition-all cursor-pointer relative ${
                          isSelected
                            ? 'border-blue-500 bg-blue-50/80 dark:bg-blue-950/40 text-blue-900 dark:text-blue-100 shadow-xs ring-2 ring-blue-500/30'
                            : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {isSelected && (
                          <div className="absolute top-2 right-2 w-4 h-4 rounded-full bg-blue-600 text-white flex items-center justify-center">
                            <Check className="w-2.5 h-2.5 stroke-[3]" />
                          </div>
                        )}
                        <div className="flex items-center gap-2 mb-1.5 pr-5">
                          <div
                            className="w-6 h-6 rounded-lg flex items-center justify-center shrink-0 shadow-2xs"
                            style={{ backgroundColor: acc.color || '#3B82F6', color: '#FFFFFF' }}
                          >
                            <DynamicIcon name={acc.icon || 'Landmark'} className="w-3.5 h-3.5 text-white" />
                          </div>
                          <span className="text-xs font-bold truncate leading-tight">
                            {acc.name}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-[11px] font-mono font-bold text-slate-900 dark:text-white truncate">
                            {formatCurrency(acc.balance, acc.currency)}
                          </span>
                          {idx === 0 && (
                            <span className="text-[9px] font-extrabold px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300 shrink-0">
                              #1
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Payment Mode Selector */}
              <div>
                <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Payment Mode
                </label>
                <div className="flex gap-1.5 overflow-x-auto pb-1 no-scrollbar">
                  {paymentModes.map((m) => {
                    const isSelected = formPaymentMode === m;
                    return (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setFormPaymentMode(m)}
                        className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer whitespace-nowrap ${
                          isSelected
                            ? 'bg-[#0B1528] dark:bg-blue-600 text-white shadow-xs'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                        }`}
                      >
                        {m}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* Date */}
          <div>
            <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">Date</label>
            <input
              type="date"
              required
              value={formDate}
              onChange={(e) => setFormDate(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs text-slate-800 dark:text-white cursor-pointer"
            />
          </div>

          {/* Notes */}
          <div>
            <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">Notes (Optional)</label>
            <input
              type="text"
              placeholder="Add remark or invoice number..."
              value={formNotes}
              onChange={(e) => setFormNotes(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs text-slate-800 dark:text-white"
            />
          </div>

          {/* Actions */}
          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              disabled={isSaving}
              onClick={onClose}
              className="px-4 py-2 text-xs font-bold text-slate-500 hover:text-slate-700 dark:hover:text-slate-300 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="px-5 py-2.5 rounded-xl bg-[#0B1528] dark:bg-blue-600 text-white font-bold text-xs shadow-md cursor-pointer hover:bg-[#111e38] transition disabled:opacity-50 flex items-center gap-2"
            >
              {isSaving ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Saving...</span>
                </>
              ) : (
                <span>Record Entry</span>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
