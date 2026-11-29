export interface Item {
    id: number
    name: string
    description: string
    available: boolean
}

// Owner responses follow the nullable HTTP contract; the catalog keeps its existing model.
export interface OwnerItemResponse {
    id?: number | null
    name?: string | null
    description?: string | null
    available?: boolean | null
}

export interface CreateItemRequest {
    name: string
    description: string
    available: boolean
}

export type UpdateItemRequest = Partial<CreateItemRequest>

export type ItemWriteRequest =
    | {mode: 'create', body: CreateItemRequest}
    | {mode: 'edit', itemId: number, body: UpdateItemRequest}

export type ItemMutationIntent = ItemWriteRequest & {userId: number}

export interface ItemUnknownOutcome {
    intent: ItemMutationIntent
    acknowledged: boolean
}

export type ItemRecoveryRegistry = Map<number, ItemUnknownOutcome[]>

export type ItemWriteState = 'pending' | 'settled' | 'changed'
