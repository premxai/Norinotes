import { Suspense } from "react";
import { Inbox } from "@/components/app/inbox/Inbox";

/** The Inbox is the layout of /inbox and /inbox/:id, so the list stays put while messages open . */
export default function InboxLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <Suspense>
        <Inbox />
      </Suspense>
      {children}
    </>
  );
}
