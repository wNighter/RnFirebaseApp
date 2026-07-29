import {ref, uploadBytes, getDownloadURL, deleteObject, listAll} from 'firebase/storage';
import {storage, auth} from './firebase';

// 上传文件到 Firebase Storage
// fileBlob: Blob 或 File 对象（从 react-native-image-picker 等获取）
// remoteName: 存储文件名（如 'avatar.jpg'）
// 返回下载 URL
export async function uploadFile(fileBlob, remoteName) {
  const uid = auth.currentUser?.uid;
  if (!uid) {
    throw new Error('Must be signed in to upload files');
  }
  const storageRef = ref(storage, `users/${uid}/${remoteName}`);
  await uploadBytes(storageRef, fileBlob);
  return getDownloadURL(storageRef);
}

// 删除文件
export async function deleteFile(remoteName) {
  const uid = auth.currentUser?.uid;
  if (!uid) {
    throw new Error('Must be signed in to delete files');
  }
  const storageRef = ref(storage, `users/${uid}/${remoteName}`);
  return deleteObject(storageRef);
}

// 列出当前用户所有文件
export async function listUserFiles() {
  const uid = auth.currentUser?.uid;
  if (!uid) {
    throw new Error('Must be signed in to list files');
  }
  const storageRef = ref(storage, `users/${uid}`);
  const result = await listAll(storageRef);
  return result.items;
}
