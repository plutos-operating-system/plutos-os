// Screen 1: what changes and what stays (design 3.2, in plain words).
import { Button } from "@plutos/app/components/Button";
import { Heading } from "./Heading";

export const CHANGES: string[] = [
  "The sign-in screen. Plutos's own sign-in screen replaces Ubuntu's.",
  "The desktop. Plutos's desktop starts instead of the Ubuntu desktop and its dock. The Ubuntu desktop is hidden and never started.",
  "Ubuntu's welcome tour, update reminder and software store do not start. Plutos has its own.",
  "The look of the start-up screen and the boot menu switches to Plutos's. Ubuntu's stays installed.",
];

export const STAYS: string[] = [
  "Ubuntu's updates: the kernel, drivers, apps, Snap and Flatpak packages and firmware keep updating.",
  "Your accounts, passwords, home folders and files. Nothing in your folders is touched.",
  "Your apps, such as Firefox and LibreOffice. They open in Plutos.",
  "Wi-Fi networks, VPNs, printers and Bluetooth pairings.",
  "Your saved passwords.",
  "Your keyboard layout, text size, colours, clock format and accessibility switches. Plutos reads them from the same settings.",
  "The Ubuntu desktop itself stays installed for 30 days, so you can go back even without internet. After that Settings offers to remove it, and asks first.",
  "Ubuntu stays Ubuntu underneath. Plutos shows as running on Ubuntu 26.04.",
];

export function Changes({ onNext }: { onNext: () => void }) {
  return (
    <section class="cv-screen" aria-labelledby="cv-title">
      <Heading>Make Plutos your desktop</Heading>
      <p class="cv-lead" id="cv-title">
        Here is what changes and what stays. You can go back to the Ubuntu desktop later.
      </p>
      <div class="cv-cols">
        <section class="cv-col" aria-labelledby="cv-changes">
          <h2 id="cv-changes">What changes</h2>
          <ul>
            {CHANGES.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </section>
        <section class="cv-col" aria-labelledby="cv-stays">
          <h2 id="cv-stays">What stays</h2>
          <ul>
            {STAYS.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </section>
      </div>
      <div class="cv-actions">
        <Button primary onClick={onNext}>
          Next: check this computer
        </Button>
      </div>
    </section>
  );
}
