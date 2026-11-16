import Image from "next/image";

/**
 * The Pamoja Network wordmark: logo image + two-line name.
 * `variant="light"` flips the text colour for dark backgrounds (footer).
 */
export default function Brand({ size = 140, light = false, nameOnly = false, hideName = true }) {
  return (
    <span className="brand">
      {!nameOnly && (
        <Image
          className="brand__logo"
          src="/pamoja-logo.png"
          alt="Pamoja Network logo"
          width={size}
          height={size / 2}
          priority
          style={{
            width: size,
            height: "auto",
            objectFit: "contain",
            objectPosition: "center",
            borderRadius: "8px",
            boxShadow: "0 4px 12px rgba(20, 58, 102, 0.14)"
          }}
        />
      )}
      {(nameOnly || !hideName) && (
        <span className="brand__name" style={light ? { color: "#fff" } : undefined}>
          PAMOJA
          <span>NETWORK</span>
        </span>
      )}
    </span>
  );
}
