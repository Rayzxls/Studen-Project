import { StrictMode } from "react";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { OwnerPasswordForm } from "@/components/auth/owner-password-form";
import { completeOwnerRecoveryAction } from "@/app/(auth)/reset-password/confirm/actions";

vi.mock("@/app/(auth)/reset-password/confirm/actions", () => ({
  completeOwnerRecoveryAction: vi.fn(async () => ({})),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  history.replaceState(null, "", "/");
});

it("removes the secret from the URL and passes it only on submit", async () => {
  const token = "ab".repeat(32);
  history.replaceState(null, "", "/reset-password/confirm?owner=1#" + token);
  const { container } = render(
    <StrictMode>
      <OwnerPasswordForm />
    </StrictMode>
  );
  expect(location.hash).toBe("");
  expect(container.innerHTML).not.toContain(token);
  expect(completeOwnerRecoveryAction).not.toHaveBeenCalled();
  fireEvent.submit(container.querySelector("form")!);
  await waitFor(() =>
    expect(completeOwnerRecoveryAction).toHaveBeenCalledTimes(1)
  );
  expect(
    vi.mocked(completeOwnerRecoveryAction).mock.calls[0][1].get("token")
  ).toBe(token);
});

it("does not submit a missing proof", async () => {
  const { container } = render(<OwnerPasswordForm />);
  fireEvent.submit(container.querySelector("form")!);
  expect(await screen.findByText(/กรุณาเปิดลิงก์/)).toBeInTheDocument();
  expect(completeOwnerRecoveryAction).not.toHaveBeenCalled();
});
