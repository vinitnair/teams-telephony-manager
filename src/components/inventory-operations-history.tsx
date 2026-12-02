import { useState } from 'react';
import { AlertCircle, ChevronLeft, ChevronRight, ClipboardList, RefreshCw, UserMinus } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { OffboardingRequestDialog } from '@/components/offboarding-request-dialog';
import { ErrorDetail } from '@/components/error-detail';
import { emptyDetailsMessage } from '@/lib/error-text';
import { PageHero } from '@/components/page-hero';
import { Skeleton } from '@/components/ui/skeleton';
import { useInventoryOperationItemsPage, useInventoryOperationsPage } from '@/data/hooks';
import { formatCount, formatDateTime } from '@/lib/utils';

const OPERATIONS_PAGE_SIZE = 25;
const ITEMS_PAGE_SIZE = 50;

function operationLabel(type?: string): string {
  switch (type?.toLowerCase()) {
    case 'directoryimport':
      return 'Directory import';
    case 'inventoryrebuild':
      return 'Inventory rebuild';
    case 'offboarding':
      return 'Number offboarding';
    case 'addrange':
      return 'Ranges added';
    case 'addextension':
      return 'Extension numbers added';
    default:
      return type || 'Inventory operation';
  }
}

const STATUS_LABELS: Record<string, string> = {
  requested: 'Requested',
  validating: 'Checking',
  pendingapproval: 'Awaiting approval',
  approved: 'Approved',
  running: 'Running',
  completed: 'Completed',
  completedwitherrors: 'Completed with errors',
  rejected: 'Rejected',
  expired: 'Expired',
  invalid: 'Not eligible',
  failed: 'Failed',
};

function statusLabel(status?: string): string {
  return (status && STATUS_LABELS[status.toLowerCase()]) || status || '—';
}

function statusVariant(status?: string): 'default' | 'secondary' | 'destructive' | 'outline' {
  switch (status?.toLowerCase()) {
    case 'completed':
      return 'default';
    case 'rejected':
    case 'expired':
    case 'invalid':
    case 'failed':
    case 'completedwitherrors':
      return 'destructive';
    default:
      return 'secondary';
  }
}

// Shows who actually created the row (set by Dataverse and not editable by the user), not the free-text column
// a client could fill in with someone else's name.
function requesterName(operation: { vn_requestedbyemail?: string }): string {
  const system = (operation as unknown as Record<string, unknown>)['_createdby_value@OData.Community.Display.V1.FormattedValue'];
  return (typeof system === 'string' && system) || operation.vn_requestedbyemail || '';
}

function displayValue(value?: string | number | null): string {
  if (value === undefined || value === null || value === '') return '—';
  return typeof value === 'number' ? formatCount(value) : String(value);
}

function itemLabel(item: {
  vn_telephonenumber?: string;
  vn_rangestart?: string;
  vn_rangeend?: string;
  vn_itemname?: string;
}): string {
  if (item.vn_telephonenumber) return item.vn_telephonenumber;
  if (item.vn_rangestart && item.vn_rangeend) return item.vn_itemname || `${item.vn_rangestart} to ${item.vn_rangeend}`;
  return displayValue(item.vn_itemname);
}

interface InventoryOperationsHistoryProps {
  onBackToAssignments: () => void;
}

export default function InventoryOperationsHistory({ onBackToAssignments }: InventoryOperationsHistoryProps) {
  const [page, setPage] = useState(1);
  const [selectedOperationId, setSelectedOperationId] = useState<string | null>(null);
  const [itemPage, setItemPage] = useState(1);
  const [requestOpen, setRequestOpen] = useState(false);
  const { data, isLoading, isFetching, isError, error, refetch } = useInventoryOperationsPage(page, OPERATIONS_PAGE_SIZE);
  const {
    data: itemData,
    isLoading: itemsLoading,
    isError: itemsError,
  } = useInventoryOperationItemsPage(selectedOperationId, itemPage, ITEMS_PAGE_SIZE);

  const operations = data?.records ?? [];
  const totalCount = data?.totalCount ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalCount / OPERATIONS_PAGE_SIZE));
  const itemTotalCount = itemData?.totalCount ?? 0;
  const itemTotalPages = Math.max(1, Math.ceil(itemTotalCount / ITEMS_PAGE_SIZE));

  return (
    <div className="p-4 sm:p-6 lg:p-8 space-y-6 brand-shell">
      <PageHero
        icon={ClipboardList}
        title="Inventory History"
        subtitle="Review directory imports, added ranges, and number offboarding"
        actions={
          <div className="flex items-center gap-2">
            <Button size="sm" onClick={() => setRequestOpen(true)}>
              <UserMinus className="mr-1.5 h-4 w-4" />
              Request offboarding
            </Button>
            <Button variant="outline" size="sm" onClick={onBackToAssignments}>
              Assignment history
            </Button>
            <Button variant="outline" size="icon" onClick={() => void refetch()} disabled={isFetching} aria-label="Refresh inventory history">
              <RefreshCw className={`h-4 w-4 ${isFetching ? 'animate-spin' : ''}`} />
            </Button>
          </div>
        }
      />
      <OffboardingRequestDialog open={requestOpen} onOpenChange={setRequestOpen} />

      {isError ? (
        <Card className="brand-card">
          <CardContent className="flex items-center gap-3 p-6 text-destructive">
            <AlertCircle className="h-5 w-5 shrink-0" />
            <div className="min-w-0">
              <p>Inventory history could not be loaded. Refresh the page or try again.</p>
              {error != null && (
                <p className="mt-1 break-words text-xs text-muted-foreground">
                  {(error as { message?: string }).message || JSON.stringify(error)}
                </p>
              )}
            </div>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {isLoading ? (
            Array.from({ length: 6 }, (_, index) => (
              <Card key={index} className="brand-card p-4">
                <Skeleton className="h-5 w-48" />
                <Skeleton className="mt-3 h-4 w-72 max-w-full" />
              </Card>
            ))
          ) : operations.length === 0 ? (
            <Card className="brand-card">
              <CardContent className="py-16 text-center text-muted-foreground">
                No inventory uploads or deletions have been recorded yet.
              </CardContent>
            </Card>
          ) : (
            operations.map((operation) => {
              const id = operation.vn_inventoryoperationsid;
              const isSelected = selectedOperationId === id;
              const isOffboarding = operation.vn_operationtype?.toLowerCase() === 'offboarding';
              // Requests carry their JSON in the summary column; only a readable summary is shown.
              const isRequest =
                isOffboarding ||
                ['addrange', 'addextension'].includes(operation.vn_operationtype?.toLowerCase() ?? '');
              const awaiting = operation.vn_status?.toLowerCase() === 'pendingapproval';
              return (
                <Card key={id} className="brand-card shadow-sm">
                  <CardContent className="p-4 sm:p-5">
                    <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0 space-y-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge variant="secondary">{operationLabel(operation.vn_operationtype)}</Badge>
                          <Badge variant={statusVariant(operation.vn_status)}>{statusLabel(operation.vn_status)}</Badge>
                        </div>
                        <h2 className="font-semibold text-foreground">
                          {operation.vn_operationname || operationLabel(operation.vn_operationtype)}
                        </h2>
                        {isRequest ? (
                          operation.vn_requestsummary && !operation.vn_requestsummary.startsWith('{') && (
                            <p className="text-sm text-muted-foreground">{operation.vn_requestsummary}</p>
                          )
                        ) : (
                          <p className="text-sm text-muted-foreground">
                            {displayValue(operation.vn_sourcefilename)}
                            {operation.vn_sourcehash ? ` · SHA-256 ${operation.vn_sourcehash}` : ''}
                          </p>
                        )}
                        <p className="text-xs text-muted-foreground">
                          Requested {formatDateTime(operation.vn_requestedon || operation.createdon || '')}
                          {requesterName(operation) ? ` by ${requesterName(operation)}` : ''}
                        </p>
                        {isOffboarding && awaiting && (
                          <p className="text-sm text-amber-700 dark:text-amber-400">
                            Waiting for approval from {displayValue(operation.vn_approveremail)}
                            {operation.vn_expireson ? ` · expires ${formatDateTime(operation.vn_expireson)}` : ''}
                          </p>
                        )}
                        {isOffboarding && operation.vn_approvedbyemail && (
                          <p className="text-xs text-muted-foreground">
                            Decision by {operation.vn_approvedbyemail}
                            {operation.vn_approvedon ? ` on ${formatDateTime(operation.vn_approvedon)}` : ''}
                          </p>
                        )}
                        {operation.vn_errordetail && <ErrorDetail text={operation.vn_errordetail} />}
                      </div>
                      <div className="flex shrink-0 flex-wrap items-center gap-3 sm:justify-end">
                        <div className="text-sm text-muted-foreground">
                          <span className="font-medium text-foreground">{displayValue(operation.vn_successcount)}</span> succeeded
                          <span className="mx-1">·</span>
                          <span className="font-medium text-foreground">{displayValue(operation.vn_failurecount)}</span> failed
                          <span className="mx-1">·</span>
                          <span className="font-medium text-foreground">{displayValue(operation.vn_totalcount)}</span> total
                        </div>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setSelectedOperationId(isSelected ? null : id);
                            setItemPage(1);
                          }}
                        >
                          {isSelected ? 'Hide details' : 'View details'}
                        </Button>
                      </div>
                    </div>

                    {isSelected && (
                      <div className="mt-4 border-t border-border pt-4">
                        <h3 className="mb-3 text-sm font-semibold">Details</h3>
                        {itemsError ? (
                          <p className="text-sm text-destructive">Number details could not be loaded.</p>
                        ) : itemsLoading ? (
                          <Skeleton className="h-20 w-full" />
                        ) : itemData?.records.length ? (
                          <>
                            <div className="overflow-x-auto">
                              <table className="w-full min-w-[640px] text-left text-sm">
                                <thead className="text-xs text-muted-foreground">
                                  <tr>
                                    <th className="pb-2 pr-4 font-medium">Number or range</th>
                                    <th className="pb-2 pr-4 font-medium">Action</th>
                                    <th className="pb-2 pr-4 font-medium">Country / location</th>
                                    <th className="pb-2 pr-4 font-medium">Range tag</th>
                                    <th className="pb-2 font-medium">Result</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {itemData.records.map((item) => (
                                    <tr key={item.vn_inventoryoperationitemsid} className="border-t border-border/70">
                                      <td className="py-2 pr-4 font-mono">{itemLabel(item)}</td>
                                      <td className="py-2 pr-4">{displayValue(item.vn_action)}</td>
                                      <td className="py-2 pr-4">
                                        {[item.vn_countryname, item.vn_location].filter(Boolean).join(' · ') || '—'}
                                      </td>
                                      <td className="py-2 pr-4">{displayValue(item.vn_numberrangetag)}</td>
                                      <td className="py-2">
                                        {displayValue(item.vn_result)}
                                        {item.vn_errordetail && (
                                          <ErrorDetail
                                            text={item.vn_errordetail}
                                            compact
                                            tone={item.vn_result === 'Added' || item.vn_result === 'Removed' ? 'info' : 'error'}
                                          />
                                        )}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                            <div className="mt-3 flex items-center justify-between gap-3 text-sm text-muted-foreground">
                              <span>
                                Showing {(itemPage - 1) * ITEMS_PAGE_SIZE + 1}–
                                {formatCount(Math.min(itemPage * ITEMS_PAGE_SIZE, itemTotalCount))} of {formatCount(itemTotalCount)} numbers
                              </span>
                              <div className="flex gap-2">
                                <Button variant="outline" size="icon" onClick={() => setItemPage((value) => Math.max(1, value - 1))} disabled={itemPage === 1}>
                                  <ChevronLeft className="h-4 w-4" />
                                </Button>
                                <Button variant="outline" size="icon" onClick={() => setItemPage((value) => Math.min(itemTotalPages, value + 1))} disabled={itemPage >= itemTotalPages}>
                                  <ChevronRight className="h-4 w-4" />
                                </Button>
                              </div>
                            </div>
                          </>
                        ) : (
                          <p className="text-sm text-muted-foreground">
                            {emptyDetailsMessage(operation.vn_operationtype, operation.vn_status)}
                          </p>
                        )}
                      </div>
                    )}
                  </CardContent>
                </Card>
              );
            })
          )}
        </div>
      )}

      <Card className="brand-card shadow-sm">
        <CardContent className="flex items-center justify-between gap-3 p-3 text-sm text-muted-foreground">
          <span>
            {totalCount ? `Showing ${(page - 1) * OPERATIONS_PAGE_SIZE + 1}–${Math.min(page * OPERATIONS_PAGE_SIZE, totalCount)} of ${totalCount} operations` : 'No operations'}
          </span>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="icon" onClick={() => setPage((value) => Math.max(1, value - 1))} disabled={page === 1 || isFetching}>
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <span>Page {page} of {totalPages}</span>
            <Button variant="outline" size="icon" onClick={() => setPage((value) => Math.min(totalPages, value + 1))} disabled={page >= totalPages || isFetching}>
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
