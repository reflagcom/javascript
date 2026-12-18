---
"@reflag/cli": minor
---

Sign in over SSH and on machines without a browser.

- **Paste the redirect address.** `reflag login --no-browser` prints the sign-in URL instead of opening a browser. After you sign in on any computer, paste the address the browser was redirected to into the terminal. The CLI does this automatically in SSH sessions and on Linux without a display, including when a command signs you in. These sessions refresh automatically like other logins.
- **Clearer errors.** When the sign-in server rejects the CLI's registration, the error now includes the server's reason. Login and logout explain how to unset an API key that's in use.
