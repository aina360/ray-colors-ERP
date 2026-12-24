# What replaces Zoho CRM

There is no module called CRM. Its screens are in the menu as in Zoho: **Sales**, **Sales Process**, **Activities**, **Masters**
and **Integrations**. Only Management, the Sales Head and Sales see them, except Products and Vendors, which everyone may read.
The database refuses the rest, whatever they open. In the database and the API the code is still `crm`.

## What is in it

| Screen | What it is for |
|---|---|
| Sales: Leads | Who may become a customer. New inquiry → Contacted → Won, or Not relevant. **Make a customer** turns one into a party with its contact, and a deal if you want |
| Sales: Deals | What a customer needs: Inquiry received → R&D → Trial sample sent → Quotation → Won or Lost. Lost needs a reason |
| Sales Process: Quotes | Prices given to a customer: products, kg, rate, discount and GST. Draft → Sent → Negotiation → Won or Lost. A draft is changed; a sent quote is kept and **revised** under the same number |
| Sales: Accounts | One customer with their people, deals, quotes and full history |
| Sales: Contacts | The people at each account |
| Sales: Campaigns | Exhibitions, mailings and other efforts: dates, budget, what was spent, the leads each brought and the cost per lead. A lead belongs to the campaign its form names, so an exhibition that Zoho's leads came from has its leads as soon as it is added |
| Sales: Documents | Files, on their own or about an account, lead, deal or campaign, and also shown on that record. PDF, pictures, Office files, CSV, text and ZIP, up to 20 MB each |
| Activities: Tasks | What was promised and by when, open and done. The number in the menu is your own, due today or late |
| Activities: Meetings, Calls | Every one of them, across everyone. Notes are in the history of the record they are about |
| Activities: Calendar | Tasks on the day they are due, meetings and calls on the day they were held. A month or a week; choose a day to read it |
| Masters: Products | The finished goods of Setup, Items |
| Masters: Vendors | The suppliers. Purchase and the RM Store Head change them |
| Masters: Associates, Associates contact person | The agents and partners who bring business, and their people |
| Integrations: SalesInbox | Empty until a mailbox is connected |

- **Accounts are the parties of Sales** and products are the items of Setup. Nothing is kept twice.
- A call that was answered marks a new lead Contacted. A call or note can set the next follow-up in the same form.
- What was said to a lead stays on its customer's history after it is won.
- Documents are kept inside the database, so its nightly copy holds them too. Whoever added one, the Sales Head or Management can change
  or remove it. Removing hides it. A PDF or a picture opens in the browser; any other file is only downloaded.
- Calls are typed in. Zoho logged them from the phone by itself; the ERP does not do that yet.

## How the lists look

The layout follows Aina CRM, in Ray Colors' own colours. Every list of Sales, Sales Process, Activities and Masters is made by
`Listing` in `apps/web/modules/crm/listing.tsx`: tabs with counts, a search, filters, an order, the columns to show, and chips such as
My leads and Late follow-up. A list keeps what was chosen until the page is reloaded; list or board, and the columns, are remembered on that computer.

- **Board:** Leads by status, Deals and Quotes by stage, Tasks by when they are due, Calls by direction, Meetings by age. Dragging a
  Lead, a Deal, a Quote or a Task opens the same form as its button, so a note or a reason is still asked for and nothing moves by accident.
- Tasks are only open or done here. The board's Late, Today and Coming come from the date, so a task can only be dragged to Done.
- **Cards:** Accounts, Contacts and Campaigns have cards instead of a board.
- A new record opens as a page of its own. `page` on a form does that, `more` keeps a field behind "Add full details".
- Not taken over from Aina CRM: importing, exporting and changing many rows at once.

## What came from Zoho, and where it went

The Zoho account is shared by three businesses: Ray Colors, Darteno and Ray Nano. **Everything came over, each record
marked with its business.** Sales works with Ray Colors' own. Management also sees the other two, on tabs above each list,
and can read those records but not change them. Store, Sales orders, Parties and Purchase never show them.

| Zoho | Records | ERP |
|---|---|---|
| Accounts | 826 | `parties` |
| Leads | 933 | `crm_leads`. 308 of them are converted, which Zoho leaves out of its lists unless asked |
| Contacts, Deals | 858, 525 | `crm_contacts`, `crm_deals` |
| Calls, Tasks, Meetings, Notes | 4,728, 808, 4, 1,360 | `crm_activities`, on the record they were on |
| History of each lead's status and deal's stage | 801, 762 | `crm_activities` of the kind `change` |
| Products | 633 | Ray Colors' 328 in `items`, as finished goods with a 25 kg pack. The other 305 are machines and fertilisers, in `crm_products` |
| Vendors | 231 | `suppliers` |
| Quotes and their products | 278, 576 | `crm_quotes`, `crm_quote_lines`. All but one are Darteno's |
| Associates and their contacts | 10, 8 | `crm_associates`, `crm_associate_contacts`. All Ray Nano's |
| Attached files | 51 | A note with the file's name. **The files themselves are still only in Zoho** |
| Samples on deals | 2 | Among the deal's facts |
| The one sales order | 1 | A note on its deal. As a real order it would ask Store for goods from January |

- A field with no place of its own is in `extra`, by its Zoho name, and shows among the record's facts.
- Darteno and Ray Nano have steps of their own (Final Negotiation, Legal Alignment). Each is put with the nearest of ours and shows its own name.
- A few accounts and people that Zoho files under Darteno are named by Ray Colors' contacts and deals. Those are Ray Colors' here.
- Another business may have a customer of the same name as ours, or the same one twice. Only Ray Colors' names are unique.
- Every record is also kept exactly as Zoho gave it, in `zoho_originals`, so a field with no place here is not lost.
- Spellings of states are made the same (Gujrat → Gujarat). A missing one comes from the GSTIN, or reads "Not known".
- The Ray Colors team in Zoho become people with the positions Sales Head and Sales, **without a sign-in**. Give them one
  on Setup → People, or their follow-ups wait for nobody.
- A record whose customer is no longer in Zoho has it written by name.
- **Empty in Zoho, so not built:** Purchase Orders, Invoices, Cases, Price Books, Solutions.
- Campaigns was empty in Zoho too. It is here because Ray Colors asked for it, and starts empty.
- **Not readable from outside Zoho, so not counted:** Documents and SalesInbox. Files from Zoho are downloaded there and brought in with `import-zoho-files.mjs` (below). Services, Projects and Voice of the
  Customer are in Zoho's menu but not among the modules it gives out.
- Not brought over by this import: emails, and the attached files themselves. Zoho's connector lists the files but spoils their contents.

## Running the import

```
node packages/db/scripts/import-zoho.mjs <export.json> --check     does it all, then undoes it
node packages/db/scripts/import-zoho.mjs <export.json>
```

It is one transaction: everything or nothing. A record that is already there keeps what it says and only its blanks are
filled, so it is safe to run again, but a later change in Zoho is not picked up. A party, item or supplier with the same name that was typed in before
keeps what it says, and Zoho fills its blanks.

**The export holds customers' names and phone numbers. Never commit it.** On this computer it is in `private-data/`, which git ignores.

### The files

```
node packages/db/scripts/import-zoho-files.mjs <folder> --check
node packages/db/scripts/import-zoho-files.mjs <folder>
```

The folder holds files downloaded from Zoho by hand, unzipped. One that was attached to a record is known by its name and size and goes on that record.
Any other becomes a general document that all of Sales sees, unless it is in a folder named `Darteno` or `Ray Nano`: those only Management sees.
It is safe to run again, and it lists the attached files that are still missing.

## Where it lives

| Part | File |
|---|---|
| Tables, rules, lists | `packages/db/migrations/20261223000020_crm.sql`, `20261224000021_quotes.sql`, `20261225000022_activities.sql`, `20261226000023_all_businesses.sql`, `20261227000024_campaigns_documents.sql` |
| Import | `packages/db/scripts/import-zoho.mjs` |
| API | `apps/api/src/modules/crm`, `apps/api/src/modules/purchase` |
| Screens | `apps/web/modules/crm`, put in the menu by `sales`, `sales-process`, `activities`, `masters` and `integrations` beside it |
| Tests | `packages/db/tests/crm.test.ts`, `tests/e2e/entries.mjs` |

Not built: printing a quote, turning a won quote into a sales order, sending email, calls from the phone, lead assignment rules, reports.
