import { useEffect, useState, type FormEvent } from "react";
import {
  createPlannedExpense,
  deletePlannedExpense,
  getLoans,
  getPlannedExpenses,
  getSpendingTargets,
  getTransactionCategories,
  payPlannedExpense,
  updatePlannedExpense,
} from "./api";
import { daysFromToday, formatAmountInput, formatCurrency, formatDate, parseAmountInput, toDateInput } from "./format";
import type { Loan, PlannedExpense, SpendingTarget, TransactionCategory } from "./types";

type PlannedExpensesPanelProps = {
  token: string;
  /** Gọi sau mỗi thay đổi để Dashboard tải lại các ô tổng và giao dịch. */
  onChanged: () => void;
};

/** Loại khoản sắp chi: chi tiêu thường, hoặc trả nợ cho một khoản vay. */
type Kind = "expense" | "loan";

export function dueLabel(dueOn: string) {
  const days = daysFromToday(dueOn);
  if (days < 0) return { text: `Quá hạn ${-days} ngày`, tone: "overdue" };
  if (days === 0) return { text: "Hôm nay", tone: "soon" };
  if (days <= 7) return { text: `Còn ${days} ngày`, tone: "soon" };
  return { text: `Còn ${days} ngày`, tone: "later" };
}

/** Câu hỏi xác nhận khi bấm "Đã chi" / "Đã trả". */
export function payConfirmMessage(item: PlannedExpense) {
  return item.loanId !== null
    ? `Ghi nhận đã trả nợ ${item.loanName ?? ""} ${formatCurrency(item.amount)} vào hôm nay?\n\n`
      + "Số tiền này sẽ được trừ vào khoản vay và tổng nợ."
    : `Ghi nhận đã chi "${item.note}" (${formatCurrency(item.amount)}) vào hôm nay?`;
}

export default function PlannedExpensesPanel({ token, onChanged }: PlannedExpensesPanelProps) {
  const [items, setItems] = useState<PlannedExpense[]>([]);
  const [categories, setCategories] = useState<TransactionCategory[]>([]);
  const [targets, setTargets] = useState<SpendingTarget[]>([]);
  const [loans, setLoans] = useState<Loan[]>([]);
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [kind, setKind] = useState<Kind>("expense");
  const [dueOn, setDueOn] = useState(() => toDateInput(new Date()));
  const [categoryId, setCategoryId] = useState("");
  const [targetId, setTargetId] = useState("");
  const [loanId, setLoanId] = useState("");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let active = true;
    Promise.all([
      getPlannedExpenses(token),
      getTransactionCategories(token, "EXPENSE"),
      getSpendingTargets(token),
      getLoans(token).catch(() => null),
    ])
      .then(([planned, expenseCategories, availableTargets, loanOverview]) => {
        if (!active) return;
        setItems(planned);
        setCategories(expenseCategories);
        setTargets(availableTargets);
        setLoans(loanOverview?.loans ?? []);
        setCategoryId((current) => current || (expenseCategories[0] ? String(expenseCategories[0].id) : ""));
        setTargetId((current) => current || (availableTargets[0] ? String(availableTargets[0].id) : ""));
      })
      .catch((requestError: unknown) => {
        if (active) setError(requestError instanceof Error ? requestError.message : "Không tải được khoản sắp chi.");
      });
    return () => {
      active = false;
    };
  }, [token]);

  /** Tải lại khoản vay (số còn nợ / đã lên lịch thay đổi sau mỗi lần lưu hoặc trả). */
  function reloadLoans() {
    getLoans(token).then((overview) => setLoans(overview.loans)).catch(() => undefined);
  }

  const total = items.reduce((sum, item) => sum + item.amount, 0);
  // Khoản vay còn nợ (khi sửa thì vẫn giữ khoản vay đang chọn trong danh sách).
  const openLoans = loans.filter((loan) => !loan.paidOff || String(loan.id) === loanId);
  const selectedLoan = loans.find((loan) => String(loan.id) === loanId) ?? null;
  const editingItem = editingId === null ? null : items.find((item) => item.id === editingId) ?? null;
  // Phần nợ còn có thể lên lịch trả = còn nợ − đã lên lịch (không tính khoản đang sửa).
  const loanAvailable = selectedLoan
    ? selectedLoan.remaining - selectedLoan.scheduled + (editingItem?.loanId === selectedLoan.id ? editingItem.amount : 0)
    : 0;

  function suggestedLoanAmount(loan: Loan) {
    const available = Math.max(0, loan.remaining - loan.scheduled);
    return loan.repaymentMode === "INSTALLMENT" && loan.installmentAmount
      ? Math.min(loan.installmentAmount, available)
      : available;
  }

  function chooseLoan(id: string) {
    setLoanId(id);
    const loan = loans.find((entry) => String(entry.id) === id);
    if (!loan || editingId !== null) return;
    const suggested = suggestedLoanAmount(loan);
    setAmount(suggested > 0 ? formatAmountInput(String(suggested)) : "");
    setNote(`Trả nợ ${loan.lenderName}`);
  }

  function changeKind(next: Kind) {
    setKind(next);
    setError("");
    if (next === "loan" && !loanId && openLoans[0]) chooseLoan(String(openLoans[0].id));
  }

  function resetForm() {
    setEditingId(null);
    setKind("expense");
    setLoanId("");
    setDueOn(toDateInput(new Date()));
    setAmount("");
    setNote("");
    setTargetId(targets[0] ? String(targets[0].id) : "");
  }

  function startEdit(item: PlannedExpense) {
    setError("");
    setNotice("");
    setEditingId(item.id);
    setKind(item.loanId !== null ? "loan" : "expense");
    setLoanId(item.loanId !== null ? String(item.loanId) : "");
    setDueOn(item.dueOn);
    if (item.categoryId !== null) setCategoryId(String(item.categoryId));
    setTargetId(item.targetId === null ? (targets[0] ? String(targets[0].id) : "") : String(item.targetId));
    setAmount(formatAmountInput(String(item.amount)));
    setNote(item.note);
    setFormOpen(true);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const isLoan = kind === "loan";
      const input = {
        categoryId: isLoan ? null : Number(categoryId),
        targetId: isLoan || !targetId ? null : Number(targetId),
        loanId: isLoan ? Number(loanId) : null,
        amount: parseAmountInput(amount),
        note,
        dueOn,
      };
      const saved = editingId === null
        ? await createPlannedExpense(token, input)
        : await updatePlannedExpense(token, editingId, input);
      setItems((current) =>
        [saved, ...current.filter((item) => item.id !== saved.id)].sort((left, right) => left.dueOn.localeCompare(right.dueOn)),
      );
      setNotice(editingId === null ? "Đã thêm khoản sắp chi." : "Đã cập nhật khoản sắp chi.");
      resetForm();
      setFormOpen(false);
      reloadLoans();
      onChanged();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Không lưu được khoản sắp chi.");
    } finally {
      setBusy(false);
    }
  }

  async function handlePay(item: PlannedExpense) {
    if (!window.confirm(payConfirmMessage(item))) return;
    setError("");
    setNotice("");
    try {
      await payPlannedExpense(token, item.id);
      setItems((current) => current.filter((entry) => entry.id !== item.id));
      setNotice(item.loanId !== null
        ? `Đã trả ${formatCurrency(item.amount)} cho khoản vay ${item.loanName ?? ""}, tổng nợ đã giảm tương ứng.`
        : `Đã chuyển "${item.note}" thành khoản chi hôm nay.`);
      if (item.loanId !== null) reloadLoans();
      onChanged();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Không ghi nhận được.");
    }
  }

  async function handleDelete(item: PlannedExpense) {
    if (!window.confirm(`Xóa khoản sắp chi "${item.note}"?`)) return;
    setError("");
    setNotice("");
    try {
      await deletePlannedExpense(token, item.id);
      setItems((current) => current.filter((entry) => entry.id !== item.id));
      if (editingId === item.id) resetForm();
      if (item.loanId !== null) reloadLoans();
      onChanged();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Không xóa được.");
    }
  }

  const canSubmit = kind === "loan" ? Boolean(loanId) : Boolean(categoryId);

  return (
    <section className="content-card planning-card" aria-label="Khoản sắp phải chi">
      <div className="section-heading planning-heading">
        <div><span className="eyebrow">ĐÃ BIẾT TRƯỚC</span><h2>Khoản sắp phải chi</h2></div>
        {!formOpen && (
          <button type="button" className="button button-install" onClick={() => { resetForm(); setFormOpen(true); }}>+ Thêm khoản</button>
        )}
      </div>

      {formOpen && (
        <form className="transaction-form planning-form" onSubmit={handleSubmit}>
          <span className="transaction-field-label" id="planned-kind-label">Loại khoản</span>
          <div className="segmented planned-kind" role="radiogroup" aria-labelledby="planned-kind-label">
            <button type="button" role="radio" aria-checked={kind === "expense"} className={kind === "expense" ? "active" : ""} onClick={() => changeKind("expense")}>
              Chi tiêu
            </button>
            <button type="button" role="radio" aria-checked={kind === "loan"} className={kind === "loan" ? "active" : ""} onClick={() => changeKind("loan")}>
              Trả nợ khoản vay
            </button>
          </div>

          {kind === "loan" && (
            openLoans.length === 0 ? (
              <p className="field-hint">Chưa có khoản vay nào còn nợ. Thêm khoản vay ở mục "Khoản vay" trước.</p>
            ) : (
              <>
                <label htmlFor="planned-loan">Trả cho khoản vay nào?</label>
                <select id="planned-loan" value={loanId} required onChange={(event) => chooseLoan(event.target.value)}>
                  <option value="" disabled>-- Chọn khoản vay --</option>
                  {openLoans.map((loan) => (
                    <option value={loan.id} key={loan.id}>
                      Vay {loan.lenderName}{loan.note ? ` · ${loan.note}` : ""} — còn nợ {formatCurrency(loan.remaining)}
                    </option>
                  ))}
                </select>
                {selectedLoan && (
                  <small className="field-hint">
                    Còn nợ {formatCurrency(selectedLoan.remaining)}
                    {selectedLoan.scheduled > 0 ? ` · đã lên lịch trả ${formatCurrency(selectedLoan.scheduled)}` : ""}
                    {" · "}có thể lên lịch thêm tối đa {formatCurrency(Math.max(0, loanAvailable))}.
                    {" "}Khi bấm "Đã trả", số tiền sẽ được trừ vào khoản vay này.
                  </small>
                )}
              </>
            )
          )}

          <div className="planning-form-grid">
            <div>
              <label htmlFor="planned-due">{kind === "loan" ? "Hạn phải trả" : "Hạn phải chi"}</label>
              <input
                id="planned-due"
                type="date"
                value={dueOn}
                min={kind === "loan" ? selectedLoan?.borrowedOn : undefined}
                required
                onChange={(event) => setDueOn(event.target.value)}
              />
            </div>
            <div>
              <label htmlFor="planned-amount">Số tiền (₫)</label>
              <input
                id="planned-amount"
                inputMode="numeric"
                value={amount}
                required
                maxLength={17}
                autoComplete="off"
                placeholder="Ví dụ: 5,000,000"
                onChange={(event) => setAmount(formatAmountInput(event.target.value))}
              />
            </div>
          </div>

          {kind === "expense" && (
            <>
              <label htmlFor="planned-category">Danh mục chi</label>
              <select id="planned-category" value={categoryId} required onChange={(event) => setCategoryId(event.target.value)}>
                {categories.map((category) => <option value={category.id} key={category.id}>{category.name}</option>)}
              </select>
              <span className="transaction-field-label" id="planned-target-label">Chi cho ai?</span>
              <div className="target-chips" role="radiogroup" aria-labelledby="planned-target-label">
                {targets.map((target) => (
                  <button
                    type="button"
                    role="radio"
                    key={target.id}
                    className={`target-chip${String(target.id) === targetId ? " active" : ""}`}
                    aria-checked={String(target.id) === targetId}
                    onClick={() => setTargetId(String(target.id))}
                  >{target.name}</button>
                ))}
              </div>
            </>
          )}

          <label htmlFor="planned-note">{kind === "loan" ? "Ghi chú" : "Cần chi cho việc gì?"}</label>
          <input
            id="planned-note"
            value={note}
            required
            maxLength={500}
            placeholder={kind === "loan" ? "Ví dụ: trả nợ bố mẹ tháng 12" : "Ví dụ: học phí kỳ 2, tiền điện tháng 12, mừng cưới..."}
            onChange={(event) => setNote(event.target.value)}
          />
          {error && <div className="form-error" role="alert">{error}</div>}
          <div className="transaction-form-actions">
            <button className="button button-primary transaction-submit" type="submit" disabled={busy || !canSubmit}>
              {busy ? "Đang lưu..." : editingId === null ? "Lưu khoản sắp chi" : "Lưu thay đổi"}
            </button>
            <button className="button button-install transaction-cancel" type="button" disabled={busy} onClick={() => { resetForm(); setFormOpen(false); setError(""); }}>Hủy</button>
          </div>
        </form>
      )}

      {!formOpen && error && <div className="form-error" role="alert">{error}</div>}
      {notice && <div className="form-success" role="status">{notice}</div>}

      {items.length === 0 ? (
        <p className="transaction-empty">Chưa có khoản nào sắp phải chi. Thêm những khoản đã biết trước (kể cả trả nợ) để ví tiền phản ánh đúng hơn.</p>
      ) : (
        <ul className="planned-list">
          {items.map((item) => (
            <PlannedRow
              key={item.id}
              item={item}
              onPay={() => void handlePay(item)}
              onEdit={() => startEdit(item)}
              onDelete={() => void handleDelete(item)}
            />
          ))}
        </ul>
      )}
      {items.length > 0 && (
        <div className="daily-total-row">
          <span>Tổng {items.length} khoản sắp chi</span>
          <strong className="expense-total">{formatCurrency(total)}</strong>
        </div>
      )}
    </section>
  );
}

/** Một dòng khoản sắp chi; dùng chung cho trang "Khoản sắp phải chi" và ô chi tiết ở Tổng quan. */
export function PlannedRow({
  item,
  onPay,
  onEdit,
  onDelete,
}: {
  item: PlannedExpense;
  onPay: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
}) {
  const due = dueLabel(item.dueOn);
  const isLoan = item.loanId !== null;
  return (
    <li className="planned-row">
      <div className={`planned-due planned-due-${due.tone}`}>
        <strong>{formatDate(item.dueOn).slice(0, 5)}</strong>
        <span>{due.text}</span>
      </div>
      <div className="planned-text">
        <strong>{item.note}</strong>
        {isLoan ? (
          <span><em className="planned-tag planned-loan-tag">Trả nợ</em> khoản vay {item.loanName}</span>
        ) : (
          <span>{item.categoryName} · <em className="transaction-target-tag">{item.targetName}</em></span>
        )}
      </div>
      <strong className="planned-amount expense-total">{formatCurrency(item.amount)}</strong>
      <div className="planned-actions">
        <button type="button" className="planned-pay" onClick={onPay}>{isLoan ? "Đã trả" : "Đã chi"}</button>
        {onEdit && <button type="button" className="transaction-edit-button" onClick={onEdit}>Sửa</button>}
        {onDelete && (
          <button type="button" className="transaction-edit-button planned-delete" aria-label={`Xóa ${item.note}`} onClick={onDelete}>Xóa</button>
        )}
      </div>
    </li>
  );
}
