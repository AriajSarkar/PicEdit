// IndexedDB wrapper for background remover session and history storage

const DB_NAME = 'bg-remover';
const DB_VERSION = 3;

interface StoreConfig {
	name: string;
	keyPath: string;
}

const STORES: StoreConfig[] = [
	{ name: 'history', keyPath: 'id' },
	{ name: 'settings', keyPath: 'key' },
];

let dbInstance: IDBDatabase | null = null;
let initPromise: Promise<IDBDatabase> | null = null;

export async function openDB(): Promise<IDBDatabase> {
	if (dbInstance) return dbInstance;
	if (initPromise) return initPromise;

	initPromise = new Promise<IDBDatabase>((resolve, reject) => {
		const request = indexedDB.open(DB_NAME, DB_VERSION);

		request.onerror = () => {
			initPromise = null;
			reject(request.error);
		};

		request.onsuccess = () => {
			const db = request.result;
			db.onversionchange = () => {
				db.close();
				dbInstance = null;
				initPromise = null;
			};
			dbInstance = db;
			resolve(db);
		};

		request.onupgradeneeded = (event) => {
			const db = (event.target as IDBOpenDBRequest).result;

			for (const store of STORES) {
				if (!db.objectStoreNames.contains(store.name)) {
					db.createObjectStore(store.name, { keyPath: store.keyPath });
				}
			}

			if (db.objectStoreNames.contains('modelCache')) {
				db.deleteObjectStore('modelCache');
			}
		};
	});

	return initPromise;
}

export async function getAllFromStore<T>(storeName: string): Promise<T[]> {
	const db = await openDB();
	return new Promise((resolve, reject) => {
		const transaction = db.transaction(storeName, 'readonly');
		const store = transaction.objectStore(storeName);
		const request = store.getAll();

		request.onerror = () => reject(request.error);
		request.onsuccess = () => resolve(request.result as T[]);
	});
}

export async function getFromStore<T>(storeName: string, key: string): Promise<T | undefined> {
	const db = await openDB();
	return new Promise((resolve, reject) => {
		const transaction = db.transaction(storeName, 'readonly');
		const store = transaction.objectStore(storeName);
		const request = store.get(key);

		request.onerror = () => reject(request.error);
		request.onsuccess = () => resolve(request.result as T | undefined);
	});
}

export async function putInStore<T>(storeName: string, item: T): Promise<void> {
	const db = await openDB();
	return new Promise((resolve, reject) => {
		const transaction = db.transaction(storeName, 'readwrite');
		const store = transaction.objectStore(storeName);
		const request = store.put(item);

		request.onerror = () => reject(request.error);
		request.onsuccess = () => resolve();
	});
}

export async function deleteFromStore(storeName: string, key: string): Promise<void> {
	const db = await openDB();
	return new Promise((resolve, reject) => {
		const transaction = db.transaction(storeName, 'readwrite');
		const store = transaction.objectStore(storeName);
		const request = store.delete(key);

		request.onerror = () => reject(request.error);
		request.onsuccess = () => resolve();
	});
}

export async function clearStore(storeName: string): Promise<void> {
	const db = await openDB();
	return new Promise((resolve, reject) => {
		const transaction = db.transaction(storeName, 'readwrite');
		const store = transaction.objectStore(storeName);
		const request = store.clear();

		request.onerror = () => reject(request.error);
		request.onsuccess = () => resolve();
	});
}
