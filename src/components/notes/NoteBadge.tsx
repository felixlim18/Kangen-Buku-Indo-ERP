import React from 'react';

/** Angka merah: catatan untuk saya yang belum dicentang. */
export const NoteBadge: React.FC<{ n: number; className?: string }> = ({ n, className = '' }) => n > 0 ? (
  <span aria-label={`${n} catatan belum selesai`} className={`inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-[#b4232f] text-white font-numeric text-[11px] font-semibold leading-none shrink-0 ${className}`}>{n > 99 ? '99+' : n}</span>
) : null;
