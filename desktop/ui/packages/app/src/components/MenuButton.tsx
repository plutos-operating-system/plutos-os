// A button in a bar (the menu bar's items): flat, rounded on hover, with
// Pikko's focus ring. `btnRef` reaches the element (to give focus back).
import type { ButtonHTMLAttributes, ComponentChildren, Ref } from "preact";

type Props = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "type" | "ref"> & {
  btnRef?: Ref<HTMLButtonElement>;
  children?: ComponentChildren;
};

export function MenuButton({ btnRef, class: cls, children, ...rest }: Props) {
  return (
    <button type="button" ref={btnRef} class={cls ? `mb ${String(cls)}` : "mb"} {...rest}>
      {children}
    </button>
  );
}
