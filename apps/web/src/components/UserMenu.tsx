"use client";

import { signOut } from "next-auth/react";

export function UserMenu({ name }: { name: string }) {
  return (
    <div className="user-chip">
      <span className="avatar">{name.slice(0, 1).toUpperCase()}</span>
      <span className="hide-sm">{name}</span>
      <button className="btn btn-ghost btn-sm" onClick={() => signOut({ callbackUrl: "/" })}>
        Sign out
      </button>
    </div>
  );
}
