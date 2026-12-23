"use client";
import { Mail } from "lucide-react";
import { ModulePage, type Screen } from "../../shared/module-page";
import { Panel } from "../../shared/ui";

// Nothing is connected yet. Reading a mailbox needs its owner to sign in once, at the mail service they use.
function SalesInbox() {
  return (
    <Panel>
      <div className="mx-auto grid max-w-xl justify-items-center gap-3 px-4 py-14 text-center">
        <span aria-hidden className="grid size-14 place-items-center rounded-full bg-brand-soft text-brand"><Mail size={26} /></span>
        <h2 className="text-lg font-semibold">No mailbox is connected yet</h2>
        <p className="text-soft">This is where the emails of your leads, contacts and accounts will be read. It stays empty until Ray Colors chooses the mailbox to connect. Emails already in Zoho SalesInbox were not brought over.</p>
      </div>
    </Panel>
  );
}

const screens: Screen[] = [{ name: "SalesInbox", Component: SalesInbox, lists: [] }];
export const IntegrationsModule = () => <ModulePage code="integrations" screens={screens} />;
