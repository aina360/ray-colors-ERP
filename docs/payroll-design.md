# HR & Payroll

Built into the ERP as its own module (`hr`), from the rules settled in the owner's HRMP conversation
(a Google Apps Script app). Salaries are visible only to Management, HR and Accounts; everyone else does not
see the module, and the database refuses them.

## Month cycle

HR enters attendance → **Submit** → Management reviews, returns or **approves** (locked) → Accounts marks each
person paid. Advances are entered around the 22nd and come off that month's salary by themselves.

## How pay is worked out

| | SF (monthly) | VS (daily wage) |
|---|---|---|
| HR enters | present, paid leave, unpaid leave, absent, paid holidays, short leaves | total hours |
| Earned | gross ÷ 26 × (present + paid leave (max 2) + holidays − leave cut), in every month, no cap | daily rate ÷ 8 × hours |
| Leave cut | half a day for each short leave after the 2nd | none |
| Unauthorised absence | the day is unpaid, and a further half day is deducted on its own line | none |

Both: **PF** 12% of PF wages, up to the ₹25,000 ceiling. **ESI** 0.75% of the same wages, rounded up.
**PT** ₹200 when the month's earnings are ₹12,000 or more. PF and ESI apply only when the person's flag is on
and the company is registered. **TDS** and **loan EMI** are typed in. **Advance** comes from the advance
screen. A **manual adjustment** (plus or minus) needs a remark and is added after the deductions. Net is
rounded to the rupee; a negative net is shown and deducted the next month.

*PF wages* = earnings × (the person's Basic + DA ÷ their pay), never less than half. With gross ₹21,500 and
Basic + DA ₹14,208 a full month gives PF ₹1,705 and ESI ₹107 (the existing system's figures) and net ₹19,488.

## Rules that protect the figures

- Attendance is what HR enters; after the first submission, every change keeps the old value, the new one and
  HR's reason, and Management sees them side by side.
- There is no monthly override of the pay rate, and nothing that rewrites hours or rate to show the minimum
  wage. Only Management changes a person's rate. People below the minimum wage are flagged to Management alone.
- An advance is at most 40% of a month's gross, and at most what has been earned so far.
- An approved month cannot be changed.

## Where it lives

| What | Where |
|---|---|
| Tables, the sums and who may do what | `packages/db/migrations/20261222000019_payroll.sql` |
| API | `apps/api/src/modules/hr/index.ts` |
| Screens: Salaries, Attendance, Advances, Employees, Salary rules | `apps/web/modules/hr/` |
| Tests | `packages/db/tests/payroll.test.ts`, `tests/e2e/hr.mjs` (`npm run test:hr`) |

Sample data adds made-up staff and the sign-in `hr.office`. On a server that already has data, add the HR person
under Setup → People, then paste the employees under HR & Payroll → Employees.

## Parts

1. **This part**: companies, employees (with import by pasting from the sheet), salary run, approval, advances,
   payment, payslip.
2. Loans with two guarantors, holiday list, TDS (new regime), PF and ESI upload files, Gujarati payslip.
3. Leave requests and HOD approval.
4. Appointment agreement and letters in English and Gujarati, joining documents.
5. Gratuity provision (Management only), increments, data health.

## To confirm

- Each person's Basic + DA. Where it is left empty, half of the pay is used.
- The minimum daily wage to compare with.
- A labour consultant should check the extra half-day (it counts as a fine) and, in part 2, deductions from
  guarantors' wages.
