# The Lab module: design and how it connects

This is our review of the "Ray Lab" conversation the client shared, and how it becomes a module of this ERP.

## 1. What changed from that conversation

Ray Lab was planned there as a **separate** Google Sheets app ("Forget original ERP").
Here it becomes a module of the ERP instead. That removes three things the separate app had to work around:

| In the separate app | In the ERP |
|---|---|
| Lot numbers and product codes were copied in | They are the same records Store and Work orders use |
| A passed or failed report had no effect on stock | It decides whether material may leave Quarantine, and whether a lot may be loaded |
| Staff had a second sign-in | One sign-in per person |

## 2. How the Lab connects to the other modules

```
 STORE  Goods inward -------> request raised by itself ----+
 STORE  Quality <------ "clear" is refused until passed ---+
                                                           |
 WORK ORDERS  lot ------> Production QC request -------> LAB
                                                           |   allocate > test > final reading > lock
 SALES  Load <--------- refused until Final QC is passed --+
                                                           |
 SETUP  items, people, positions --------------------------+
```

| Link | What happens | When it applies |
|---|---|---|
| Store → Lab | Receiving goods raises a Purchase QC request for each lot | The item has QC parameters |
| Lab → Store | That lot cannot be cleared out of Quarantine until its request is passed, or released on deviation. Hold and reject stay possible | The lot has a request |
| Work orders → Lab | Production picks the lot; the product and its tests come by themselves | Always |
| Lab → Sales | A lot cannot be loaded until its Final QC is passed or released. Every batch (/01, /02) that was sent must be | The product has QC parameters |
| Setup → Lab | Items, people and positions are the same ones | Always |

A product with **no** QC parameters is not held up anywhere. So the Lab can be switched on product by product,
without stopping Store or Dispatch on the first day.

## 3. Who does what

| Person in the conversation | Position here | Sign-in (demo) | Does |
|---|---|---|---|
| Kartik | Management | `management` | Everything |
| Nileshbhai | Technical Head | `tech.head` | Store QC, release on deviation, corrects readings, sees all |
| Harshad | Lab Incharge (new) | `lab.incharge` | Allocates, sets the sequence, gives final readings, locks |
| Machine operators | Lab Operator (new) | `lab.operator` | Only their own tests, in sequence |
| Hemantbhai | Production (new), or Production Head | `production` | Raises Production QC, sees locked reports |
| Keyur | Purchase (new) | `purchase` | Pre-shipment samples, sees the decisions |
| Office KD | KD Office | `kd.office` | Tests, parameters, allocation. No technical decisions |

## 4. The flow of one request

1. **Received.** Raised by a person, or by goods inward. The tests load from the product's QC parameters.
2. **Allocated.** The Lab Incharge gives each test to an operator who is listed for it, and sets the order.
3. **Testing.** The operator taps Start, then enters a reading, or only says the test is done.
4. **Review.** The Lab Incharge enters every final reading. Numbers are checked against the parameters; judged tests get Pass or Fail.
5. **Locked: Passed or Failed.** Only now do others see the readings. A passed Final report can be printed. A failed one cannot.
6. **After a fail:** a retest on corrected material, or release on deviation by the Lab Incharge or Technical Head.

## 5. One thing built differently, on purpose

The conversation asks that a failed result can be **altered** to release a lot, and that the report shows only the
altered value. A customer could then hold a certificate with a figure nobody measured. That exposes Ray Colors in a
customer dispute or an ISO audit. So the ERP separates three cases:

| Situation | What to do | What the report shows |
|---|---|---|
| A reading was typed wrongly | **Correct reading**, with a reason | The right value, and "Revision 1". Old value, who, when and why stay in the app |
| The material was corrected, or the result is doubted | **Retest**: a new request linked to the failed one | The new measured values |
| It is outside the limits but will be sent anyway | **Release on deviation**, with a reason | The measured value, and "Accepted on deviation" |

The same two people can still release a lot the same day. Only the hidden change is missing.

## 6. What is built now, and what comes next

**Part 1 (built):** tests with times and operators; QC parameters per product and raw material; Production, Purchase
and Store QC; allocation and sequence; the operator's screen; final readings with the last results; lock; correct,
retest, release; QC report for print or PDF; the links to Store, Work orders and Sales.

**Next, in this order:**

| Part | What |
|---|---|
| 2 | Photos and files on a test; production correction trials (T1, T2 …) and the instruction to Production |
| 3 | Product standards: recipe (Lab), process (Production), versions, approval, print by Management only |
| 4 | Shade and sample development (the F1 form, trials, client result, convert to a product) |
| 5 | Outside party testing (amount hidden from the Lab, invoice number before download) |
| 6 | Repacked bought-in material: one raw material report, many finished goods codes |
| 7 | Calibration and its block on testing; project tasks; the KPI dashboard; Gujarati labels |

## 7. Questions for Ray Colors

1. Is the Google Sheets app already in use? If so, its tests, parameters and reports must be brought over, and one day chosen to switch.
2. Is section 5 acceptable? It needs Kartik's and Nileshbhai's agreement.
3. Should a product with QC parameters be stopped from loading until its Final QC has passed? We built it as yes.
4. The exact wording of the declaration and of the Filler Free certification on today's QC report.
5. The machine list, the operators for each, and the product-wise QC parameters.
