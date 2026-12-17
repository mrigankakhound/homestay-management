import React from 'react';
import { PaginationMeta } from '../types';

interface Props {
  meta: PaginationMeta;
  onPageChange: (page: number) => void;
}

export const DataTablePagination: React.FC<Props> = ({ meta, onPageChange }) => {
  if (meta.totalPages <= 1) {
    return (
      <div className="d-flex justify-content-between align-items-center pt-2 text-muted small">
        <span>Showing {meta.total} record(s)</span>
      </div>
    );
  }

  return (
    <div className="d-flex justify-content-between align-items-center pt-3">
      <span className="text-muted small">
        Page {meta.page} of {meta.totalPages} ({meta.total} total)
      </span>
      <div className="btn-group btn-group-sm">
        <button
          type="button"
          className="btn btn-outline-secondary"
          disabled={meta.page <= 1}
          onClick={() => onPageChange(meta.page - 1)}
        >
          Previous
        </button>
        <button
          type="button"
          className="btn btn-outline-secondary"
          disabled={meta.page >= meta.totalPages}
          onClick={() => onPageChange(meta.page + 1)}
        >
          Next
        </button>
      </div>
    </div>
  );
};
