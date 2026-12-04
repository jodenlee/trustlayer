/**
 * The Ethereum diamond glyph, unmodified geometry from the ethereum.org
 * repository (ethereum/ethereum-org-website: src/components/icons/
 * eth-glyph-solid.svg). Monochrome via currentColor; inlined so no remote
 * asset is loaded. Decorative: the button label carries the name.
 *
 * The glyph is used under the ethereum.org repository's MIT License:
 *
 * Copyright (c) 2019-2026 ethereum.org contributors
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in
 * all copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
export function EthereumLogo({ size = 20 }: { size?: number }) {
  return (
    <svg
      width={(size * 12) / 20}
      height={size}
      viewBox="0 0 12 20"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M0.015625 9.67755L5.98891 0.0166016L5.98892 13.0997L0.015625 9.67755Z"
        fill="currentColor"
      />
      <path
        d="M5.98369 14.2877V19.0674L0.0780397 10.8301L5.98369 14.2877Z"
        fill="currentColor"
      />
      <path
        d="M6.00773 14.2877V19.0674L11.9133 10.8301L6.00773 14.2877Z"
        fill="currentColor"
      />
      <path
        d="M6.00773 13.0997L11.9809 9.67761L6.00773 0.0166016V13.0997Z"
        fill="currentColor"
      />
    </svg>
  );
}
