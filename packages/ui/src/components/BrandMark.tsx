// The flame mark, from the supplied files as they are (docs/design/brand-logo). The tonal files are
// for 24 px tall and more (.brand sets 28); anything smaller must use the solid Ember file.
import onDark from "../brand/ignistalks-mark-on-dark.svg";
import onLight from "../brand/ignistalks-mark-on-light.svg";

export function BrandMark(props: { alt: string }) {
  return (
    <picture>
      <source srcSet={onDark} media="(prefers-color-scheme: dark)" />
      <img src={onLight} alt={props.alt} width="36" height="43.75" />
    </picture>
  );
}
