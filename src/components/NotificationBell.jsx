import React, { useEffect, useRef } from "react";
import { mountNotifications } from "../notify.js";
import "../notify.css";

/** The bell in the header. notify.js fills the badge and draws the panel. */
export default function NotificationBell({ user }) {
  const host = useRef(null);
  useEffect(() => mountNotifications(host.current, user), [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <span ref={host}>
      <button type="button" id="sbn-bell" title="Notifications" aria-label="Notifications" aria-haspopup="dialog" aria-expanded="false">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.73 21a2 2 0 0 1-3.46 0" /></svg>
        <span id="sbn-badge" hidden />
      </button>
    </span>
  );
}
