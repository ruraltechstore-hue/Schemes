import React from "react";
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export interface SchemePaginationProps {
  currentPage: number;
  totalItems: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
  itemName?: string;
  pageSizeOptions?: number[];
  className?: string;
}

export function SchemePagination({
  currentPage,
  totalItems,
  pageSize,
  onPageChange,
  onPageSizeChange,
  itemName = "eligible schemes",
  pageSizeOptions = [10, 20, 30, 50],
  className = "",
}: SchemePaginationProps) {
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safeCurrentPage = Math.min(Math.max(1, currentPage), totalPages);

  const startIndex = totalItems === 0 ? 0 : (safeCurrentPage - 1) * pageSize + 1;
  const endIndex = Math.min(safeCurrentPage * pageSize, totalItems);

  // Generate page numbers with ellipses
  const getPageNumbers = () => {
    if (totalPages <= 5) {
      return Array.from({ length: totalPages }, (_, i) => i + 1);
    }
    const pages: (number | "ellipsis")[] = [];
    pages.push(1);

    if (safeCurrentPage > 3) {
      pages.push("ellipsis");
    }

    const start = Math.max(2, safeCurrentPage - 1);
    const end = Math.min(totalPages - 1, safeCurrentPage + 1);

    for (let i = start; i <= end; i++) {
      pages.push(i);
    }

    if (safeCurrentPage < totalPages - 2) {
      pages.push("ellipsis");
    }

    pages.push(totalPages);
    return pages;
  };

  const handlePrev = () => {
    if (safeCurrentPage > 1) {
      onPageChange(safeCurrentPage - 1);
    }
  };

  const handleNext = () => {
    if (safeCurrentPage < totalPages) {
      onPageChange(safeCurrentPage + 1);
    }
  };

  const pageNumbers = getPageNumbers();

  return (
    <div
      data-testid="scheme-pagination"
      className={`mt-6 pt-4 border-t border-border flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between text-xs text-muted-foreground ${className}`}
    >
      {/* Left side: Results Count and Page Size Selector */}
      <div className="flex flex-wrap items-center justify-between sm:justify-start gap-3 w-full sm:w-auto">
        <span data-testid="pagination-count" className="font-medium text-foreground">
          {totalItems === 0 ? (
            `No ${itemName} found`
          ) : (
            `Showing ${startIndex}–${endIndex} of ${totalItems} ${itemName}`
          )}
        </span>

        {/* Page Size Selector */}
        <div className="flex items-center gap-1.5" data-testid="page-size-container">
          <span className="text-muted-foreground whitespace-nowrap">Per page:</span>
          <Select
            value={String(pageSize)}
            onValueChange={(val) => {
              onPageSizeChange(Number(val));
            }}
          >
            <SelectTrigger
              data-testid="page-size-selector"
              aria-label="Select schemes per page"
              className="h-8 w-16 text-xs bg-background"
            >
              <SelectValue placeholder={String(pageSize)} />
            </SelectTrigger>
            <SelectContent>
              {pageSizeOptions.map((opt) => (
                <SelectItem
                  key={opt}
                  value={String(opt)}
                  data-testid={`page-size-option-${opt}`}
                >
                  {opt}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* Right side: Page Navigation Controls */}
      <div
        className="flex items-center justify-between sm:justify-end gap-1.5 w-full sm:w-auto"
        data-testid="pagination-controls"
      >
        <span
          data-testid="pagination-page-indicator"
          className="text-xs font-medium text-muted-foreground mr-1"
        >
          Page {safeCurrentPage} of {totalPages}
        </span>

        {/* Previous Button */}
        <Button
          variant="outline"
          size="sm"
          onClick={handlePrev}
          disabled={safeCurrentPage <= 1 || totalItems === 0}
          aria-label="Previous page"
          data-testid="pagination-prev"
          className="h-8 px-2.5 text-xs gap-1"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
          <span className="hidden xs:inline sm:inline">Previous</span>
        </Button>

        {/* Page Number Buttons (hidden on very small screens, visible on sm and up) */}
        <div className="hidden sm:flex items-center gap-1" data-testid="page-numbers-container">
          {pageNumbers.map((p, idx) => {
            if (p === "ellipsis") {
              return (
                <span
                  key={`ellipsis-${idx}`}
                  className="px-1 text-muted-foreground select-none"
                >
                  …
                </span>
              );
            }
            const isCurrent = p === safeCurrentPage;
            return (
              <Button
                key={p}
                variant={isCurrent ? "default" : "outline"}
                size="sm"
                onClick={() => onPageChange(p)}
                aria-label={`Page ${p}`}
                aria-current={isCurrent ? "page" : undefined}
                data-testid={`page-number-${p}`}
                className={`h-8 w-8 p-0 text-xs ${
                  isCurrent ? "font-bold pointer-events-none" : ""
                }`}
              >
                {p}
              </Button>
            );
          })}
        </div>

        {/* Next Button */}
        <Button
          variant="outline"
          size="sm"
          onClick={handleNext}
          disabled={safeCurrentPage >= totalPages || totalItems === 0}
          aria-label="Next page"
          data-testid="pagination-next"
          className="h-8 px-2.5 text-xs gap-1"
        >
          <span className="hidden xs:inline sm:inline">Next</span>
          <ChevronRight className="h-3.5 w-3.5" />
        </Button>
      </div>
    </div>
  );
}
