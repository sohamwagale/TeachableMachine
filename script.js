// ============================================================
// CONFIGURATION & STATE
// ============================================================
const SCOPES = "https://www.googleapis.com/auth/drive.file";
let CLIENT_ID = localStorage.getItem("tm_client_id") || "";
let accessToken = null;
let tokenClient = null;

const state = {
    classes: [],
    nextClassId: 1,
    driveFolderId: null,
    notebookFileId: null,
};

// ============================================================
// DOM READY
// ============================================================
document.addEventListener("DOMContentLoaded", function () {
    // Set current origin in setup modal
    var originEl = document.getElementById("current-origin");
    if (originEl) originEl.textContent = window.location.origin;

    // Add default classes
    addClass("Class 1");
    addClass("Class 2");

    // Bind events
    document.getElementById("add-class-btn").addEventListener("click", function () {
        addClass("Class " + state.nextClassId);
    });

    document.getElementById("advanced-toggle").addEventListener("click", function () {
        this.classList.toggle("collapsed");
        document.getElementById("advanced-content").classList.toggle("collapsed");
    });

    document.getElementById("reset-btn").addEventListener("click", resetDefaults);
    document.getElementById("train-btn").addEventListener("click", startTraining);
    document.getElementById("export-btn").addEventListener("click", exportModel);
    document.getElementById("sign-in-btn").addEventListener("click", handleSignIn);
    document.getElementById("sign-out-btn").addEventListener("click", handleSignOut);

    // Setup modal
    document.getElementById("save-client-id-btn").addEventListener("click", saveClientId);

    // Close modals
    document.querySelectorAll(".close-modal-btn").forEach(function (btn) {
        btn.addEventListener("click", function () {
            var modalId = btn.getAttribute("data-modal");
            closeModal(modalId);
        });
    });

    // Webcam capture
    document.getElementById("capture-btn").addEventListener("click", captureWebcamFrame);

    // Check for trained model
    document.getElementById("check-model-btn").addEventListener("click", checkForTrainedModel);

    // Try to init Google auth if client ID exists
    if (CLIENT_ID) {
        waitForGoogleScript();
    }

    updateTrainButton();
});

// ============================================================
// CLASS MANAGEMENT
// ============================================================
function addClass(name) {
    var classId = "class_" + state.nextClassId;
    state.nextClassId++;

    var classData = { id: classId, name: name, images: [] };
    state.classes.push(classData);

    renderClassCard(classData);
    updateTrainButton();
}

function removeClassById(classId) {
    state.classes = state.classes.filter(function (c) { return c.id !== classId; });
    var el = document.getElementById(classId);
    if (el) el.remove();
    updateTrainButton();
}

function getClassData(classId) {
    return state.classes.find(function (c) { return c.id === classId; });
}

function renderClassCard(classData) {
    var card = document.createElement("div");
    card.className = "card class-card";
    card.id = classData.id;

    var headerHtml = '<div class="card-header">' +
        '<div class="class-title-group">' +
        '<span class="class-title" contenteditable="true" data-class-id="' + classData.id + '">' + classData.name + '</span>' +
        '<i class="fa-solid fa-pencil class-edit-icon"></i>' +
        '</div>' +
        '<button class="class-menu-btn" data-class-id="' + classData.id + '" title="Remove class">' +
        '<i class="fa-solid fa-trash-can"></i>' +
        '</button>' +
        '</div>';

    var bodyHtml = '<div class="class-body">' +
        '<p class="image-count"><strong id="count-' + classData.id + '">0</strong> image samples</p>' +
        '<p class="samples-label">Add Image Samples:</p>' +
        '<div class="class-actions">' +
        '<button class="class-action-btn webcam-btn" data-class-id="' + classData.id + '">' +
        '<i class="fa-solid fa-video"></i>Webcam</button>' +
        '<button class="class-action-btn upload-label">' +
        '<i class="fa-solid fa-arrow-up-from-bracket"></i>Upload' +
        '<input type="file" multiple accept="image/*" class="file-input-hidden" data-class-id="' + classData.id + '">' +
        '</button>' +
        '</div>' +
        '<div class="image-grid" id="grid-' + classData.id + '"></div>' +
        '</div>';

    card.innerHTML = headerHtml + bodyHtml;

    // Bind events
    card.querySelector(".class-menu-btn").addEventListener("click", function () {
        if (state.classes.length <= 2) {
            showToast("You need at least 2 classes.", "warning");
            return;
        }
        removeClassById(classData.id);
    });

    card.querySelector(".class-title").addEventListener("blur", function () {
        var cd = getClassData(classData.id);
        if (cd) cd.name = this.textContent.trim() || "Untitled";
    });

    card.querySelector(".file-input-hidden").addEventListener("change", function (e) {
        handleFileUpload(classData.id, e.target.files);
        e.target.value = "";
    });

    card.querySelector(".webcam-btn").addEventListener("click", function () {
        openWebcam(classData.id);
    });

    document.getElementById("classes-list").appendChild(card);
}

// ============================================================
// IMAGE HANDLING
// ============================================================
function handleFileUpload(classId, files) {
    var classData = getClassData(classId);
    if (!classData) return;

    var fileArray = Array.from(files);
    var processed = 0;

    fileArray.forEach(function (file) {
        if (!file.type.startsWith("image/")) return;

        var reader = new FileReader();
        reader.onload = function (e) {
            classData.images.push({ file: file, dataUrl: e.target.result, name: file.name });
            processed++;
            if (processed === fileArray.length) {
                renderImageGrid(classId);
                updateTrainButton();
                showToast(processed + " image(s) added to " + classData.name, "success");
            }
        };
        reader.readAsDataURL(file);
    });
}

function renderImageGrid(classId) {
    var classData = getClassData(classId);
    if (!classData) return;

    var grid = document.getElementById("grid-" + classId);
    var countEl = document.getElementById("count-" + classId);
    if (!grid || !countEl) return;

    countEl.textContent = classData.images.length;
    grid.innerHTML = "";

    classData.images.forEach(function (img, index) {
        var wrapper = document.createElement("div");
        wrapper.className = "thumb-wrapper";

        var imgEl = document.createElement("img");
        imgEl.src = img.dataUrl;
        imgEl.alt = img.name;

        var removeBtn = document.createElement("button");
        removeBtn.className = "thumb-remove";
        removeBtn.innerHTML = "&times;";
        removeBtn.addEventListener("click", function () {
            classData.images.splice(index, 1);
            renderImageGrid(classId);
            updateTrainButton();
        });

        wrapper.appendChild(imgEl);
        wrapper.appendChild(removeBtn);
        grid.appendChild(wrapper);
    });
}

// ============================================================
// WEBCAM
// ============================================================
var activeWebcamClassId = null;
var webcamStream = null;
var capturedThisSession = 0;

function openWebcam(classId) {
    activeWebcamClassId = classId;
    capturedThisSession = 0;
    document.getElementById("capture-count").textContent = "0 captured";

    var video = document.getElementById("webcam-video");

    navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: 640, height: 480 } })
        .then(function (stream) {
            webcamStream = stream;
            video.srcObject = stream;
            openModal("webcam-modal");
        })
        .catch(function (err) {
            showToast("Could not access webcam: " + err.message, "error");
        });
}

function captureWebcamFrame() {
    if (!activeWebcamClassId) return;

    var video = document.getElementById("webcam-video");
    var canvas = document.getElementById("webcam-canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;

    var ctx = canvas.getContext("2d");
    ctx.drawImage(video, 0, 0);

    canvas.toBlob(function (blob) {
        if (!blob) return;
        var classData = getClassData(activeWebcamClassId);
        if (!classData) return;

        var fileName = "webcam_" + Date.now() + ".jpg";
        var file = new File([blob], fileName, { type: "image/jpeg" });

        var reader = new FileReader();
        reader.onload = function (e) {
            classData.images.push({ file: file, dataUrl: e.target.result, name: fileName });
            renderImageGrid(activeWebcamClassId);
            updateTrainButton();
            capturedThisSession++;
            document.getElementById("capture-count").textContent = capturedThisSession + " captured";
        };
        reader.readAsDataURL(blob);
    }, "image/jpeg", 0.85);
}

function closeWebcam() {
    if (webcamStream) {
        webcamStream.getTracks().forEach(function (t) { t.stop(); });
        webcamStream = null;
    }
    activeWebcamClassId = null;
}

// ============================================================
// MODALS
// ============================================================
function openModal(id) {
    document.getElementById(id).classList.add("active");
}

function closeModal(id) {
    document.getElementById(id).classList.remove("active");
    if (id === "webcam-modal") closeWebcam();
}

// ============================================================
// TRAINING BUTTON STATE
// ============================================================
function updateTrainButton() {
    var btn = document.getElementById("train-btn");
    var ready = state.classes.length >= 2 && state.classes.every(function (c) { return c.images.length > 0; });
    btn.disabled = !ready;
}

// ============================================================
// RESET DEFAULTS
// ============================================================
function resetDefaults() {
    document.getElementById("epochs-input").value = 50;
    document.getElementById("batch-size-input").value = 16;
    document.getElementById("lr-input").value = 0.001;
    showToast("Training parameters reset to defaults.", "info");
}

// ============================================================
// GOOGLE AUTHENTICATION
// ============================================================
function waitForGoogleScript() {
    if (typeof google !== "undefined" && google.accounts) {
        initGoogleAuth();
    } else {
        setTimeout(waitForGoogleScript, 200);
    }
}

function initGoogleAuth() {
    if (!CLIENT_ID) return;
    tokenClient = google.accounts.oauth2.initTokenClient({
        client_id: CLIENT_ID,
        scope: SCOPES,
        callback: onTokenResponse,
    });
}

function onTokenResponse(response) {
    if (response.error) {
        showToast("Auth failed: " + response.error, "error");
        return;
    }
    accessToken = response.access_token;
    updateAuthUI(true);
    showToast("Signed in successfully!", "success");
}

function handleSignIn() {
    if (!CLIENT_ID) {
        openModal("setup-modal");
        return;
    }
    if (!tokenClient) {
        waitForGoogleScript();
        setTimeout(function () {
            if (tokenClient) tokenClient.requestAccessToken();
            else showToast("Google API not loaded yet. Please try again.", "warning");
        }, 500);
        return;
    }
    tokenClient.requestAccessToken();
}

function handleSignOut() {
    if (accessToken) {
        google.accounts.oauth2.revoke(accessToken);
    }
    accessToken = null;
    updateAuthUI(false);
    showToast("Signed out.", "info");
}

function updateAuthUI(signedIn) {
    var signInBtn = document.getElementById("sign-in-btn");
    var authStatus = document.getElementById("auth-status");

    if (signedIn) {
        signInBtn.classList.add("hidden");
        authStatus.classList.remove("hidden");
        document.getElementById("auth-email").textContent = "Connected";
        document.getElementById("auth-avatar").src = "https://www.gstatic.com/images/branding/product/2x/googleg_48dp.png";
    } else {
        signInBtn.classList.remove("hidden");
        authStatus.classList.add("hidden");
    }
}

function saveClientId() {
    var input = document.getElementById("client-id-input");
    var id = input.value.trim();
    if (!id) {
        showToast("Please enter a valid Client ID.", "warning");
        return;
    }
    CLIENT_ID = id;
    localStorage.setItem("tm_client_id", id);
    closeModal("setup-modal");
    showToast("Client ID saved! Now click Sign In.", "success");
    waitForGoogleScript();
}

// ============================================================
// GOOGLE DRIVE API
// ============================================================
function driveRequest(url, options) {
    var defaults = { headers: { "Authorization": "Bearer " + accessToken } };
    var merged = Object.assign({}, defaults, options);
    merged.headers = Object.assign({}, defaults.headers, options.headers || {});
    return fetch(url, merged).then(function (res) {
        if (!res.ok) throw new Error("Drive API error: " + res.status);
        return res.json();
    });
}

function createDriveFolder(name, parentId) {
    var metadata = {
        name: name,
        mimeType: "application/vnd.google-apps.folder",
    };
    if (parentId) metadata.parents = [parentId];

    return driveRequest("https://www.googleapis.com/drive/v3/files", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(metadata),
    });
}

function uploadFileToDrive(fileBlob, folderId, fileName, mimeType) {
    var metadata = { name: fileName, parents: [folderId] };

    var form = new FormData();
    form.append("metadata", new Blob([JSON.stringify(metadata)], { type: "application/json" }));
    form.append("file", fileBlob);

    return fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart", {
        method: "POST",
        headers: { "Authorization": "Bearer " + accessToken },
        body: form,
    }).then(function (res) {
        if (!res.ok) throw new Error("Upload failed: " + res.status);
        return res.json();
    });
}

// ============================================================
// COLAB NOTEBOOK GENERATOR
// ============================================================
function generateNotebook(config) {
    // config: { classes: [{name, folderName}], epochs, batchSize, lr, drivePath }

    var classNames = config.classes.map(function (c) { return c.name; });
    var classNamesStr = classNames.map(function (n) { return "'" + n + "'"; }).join(", ");

    var cells = [];

    // Cell 0: Title
    cells.push(makeMarkdownCell([
        "# Teachable Machine - Model Training\n",
        "This notebook was auto-generated. Run all cells to train your model.\n",
        "Your trained model will be saved back to Google Drive."
    ]));

    // Cell 1: Install deps
    cells.push(makeCodeCell([
        "!pip install -q tensorflow pillow\n",
        "print('Dependencies installed!')"
    ]));

    // Cell 2: Mount Drive
    cells.push(makeCodeCell([
        "from google.colab import drive\n",
        "drive.mount('/content/drive')"
    ]));

    // Cell 3: Configuration
    cells.push(makeCodeCell([
        "# ---- Configuration ----\n",
        "DRIVE_FOLDER = '/content/drive/MyDrive/" + config.drivePath + "'\n",
        "CLASSES = [" + classNamesStr + "]\n",
        "EPOCHS = " + config.epochs + "\n",
        "BATCH_SIZE = " + config.batchSize + "\n",
        "LEARNING_RATE = " + config.lr + "\n",
        "IMG_SIZE = (224, 224)\n",
        "print(f'Training {len(CLASSES)} classes for {EPOCHS} epochs')"
    ]));

    // Cell 4: Data loading
    cells.push(makeCodeCell([
        "import tensorflow as tf\n",
        "from tensorflow.keras.preprocessing.image import ImageDataGenerator\n",
        "import os\n",
        "\n",
        "images_dir = os.path.join(DRIVE_FOLDER, 'images')\n",
        "\n",
        "datagen = ImageDataGenerator(\n",
        "    rescale=1.0/255.0,\n",
        "    validation_split=0.2,\n",
        "    rotation_range=20,\n",
        "    horizontal_flip=True,\n",
        "    zoom_range=0.1,\n",
        ")\n",
        "\n",
        "train_gen = datagen.flow_from_directory(\n",
        "    images_dir,\n",
        "    target_size=IMG_SIZE,\n",
        "    batch_size=BATCH_SIZE,\n",
        "    class_mode='categorical',\n",
        "    subset='training',\n",
        "    classes=CLASSES,\n",
        ")\n",
        "\n",
        "val_gen = datagen.flow_from_directory(\n",
        "    images_dir,\n",
        "    target_size=IMG_SIZE,\n",
        "    batch_size=BATCH_SIZE,\n",
        "    class_mode='categorical',\n",
        "    subset='validation',\n",
        "    classes=CLASSES,\n",
        ")\n",
        "\n",
        "print(f'Training samples: {train_gen.samples}')\n",
        "print(f'Validation samples: {val_gen.samples}')"
    ]));

    // Cell 5: Model definition
    cells.push(makeCodeCell([
        "from tensorflow.keras.applications import MobileNetV2\n",
        "from tensorflow.keras import layers, Model\n",
        "from tensorflow.keras.optimizers import Adam\n",
        "\n",
        "base_model = MobileNetV2(input_shape=(224, 224, 3), include_top=False, weights='imagenet')\n",
        "base_model.trainable = False\n",
        "\n",
        "x = base_model.output\n",
        "x = layers.GlobalAveragePooling2D()(x)\n",
        "x = layers.Dropout(0.3)(x)\n",
        "x = layers.Dense(128, activation='relu')(x)\n",
        "x = layers.Dropout(0.2)(x)\n",
        "predictions = layers.Dense(len(CLASSES), activation='softmax')(x)\n",
        "\n",
        "model = Model(inputs=base_model.input, outputs=predictions)\n",
        "model.compile(\n",
        "    optimizer=Adam(learning_rate=LEARNING_RATE),\n",
        "    loss='categorical_crossentropy',\n",
        "    metrics=['accuracy']\n",
        ")\n",
        "\n",
        "model.summary()"
    ]));

    // Cell 6: Train
    cells.push(makeCodeCell([
        "history = model.fit(\n",
        "    train_gen,\n",
        "    epochs=EPOCHS,\n",
        "    validation_data=val_gen,\n",
        "    verbose=1\n",
        ")\n",
        "\n",
        "print('\\nTraining complete!')\n",
        "print(f'Final accuracy: {history.history[\"accuracy\"][-1]:.4f}')\n",
        "print(f'Final val_accuracy: {history.history[\"val_accuracy\"][-1]:.4f}')"
    ]));

    // Cell 7: Plot
    cells.push(makeCodeCell([
        "import matplotlib.pyplot as plt\n",
        "\n",
        "fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(12, 4))\n",
        "\n",
        "ax1.plot(history.history['accuracy'], label='Train')\n",
        "ax1.plot(history.history['val_accuracy'], label='Val')\n",
        "ax1.set_title('Accuracy')\n",
        "ax1.legend()\n",
        "\n",
        "ax2.plot(history.history['loss'], label='Train')\n",
        "ax2.plot(history.history['val_loss'], label='Val')\n",
        "ax2.set_title('Loss')\n",
        "ax2.legend()\n",
        "\n",
        "plt.tight_layout()\n",
        "plt.show()"
    ]));

    // Cell 8: Save model
    cells.push(makeCodeCell([
        "save_path = os.path.join(DRIVE_FOLDER, 'trained_model')\n",
        "model.save(save_path)\n",
        "print(f'Model saved to: {save_path}')\n",
        "\n",
        "# Also save as TFLite\n",
        "converter = tf.lite.TFLiteConverter.from_saved_model(save_path)\n",
        "tflite_model = converter.convert()\n",
        "\n",
        "tflite_path = os.path.join(DRIVE_FOLDER, 'model.tflite')\n",
        "with open(tflite_path, 'wb') as f:\n",
        "    f.write(tflite_model)\n",
        "\n",
        "print(f'TFLite model saved to: {tflite_path}')\n",
        "\n",
        "# Save class labels\n",
        "labels_path = os.path.join(DRIVE_FOLDER, 'labels.txt')\n",
        "with open(labels_path, 'w') as f:\n",
        "    for cls in CLASSES:\n",
        "        f.write(cls + '\\n')\n",
        "\n",
        "print(f'Labels saved to: {labels_path}')\n",
        "print('\\n--- ALL DONE! Check your Google Drive. ---')"
    ]));

    return {
        nbformat: 4,
        nbformat_minor: 0,
        metadata: {
            colab: { provenance: [], name: "Teachable Machine Training" },
            kernelspec: { name: "python3", display_name: "Python 3" },
            language_info: { name: "python" },
        },
        cells: cells,
    };
}

function makeCodeCell(sourceLines) {
    return {
        cell_type: "code",
        source: sourceLines,
        metadata: {},
        outputs: [],
        execution_count: null,
    };
}

function makeMarkdownCell(sourceLines) {
    return {
        cell_type: "markdown",
        source: sourceLines,
        metadata: {},
    };
}

// ============================================================
// TRAINING FLOW
// ============================================================
function startTraining() {
    // Validate
    if (state.classes.length < 2) {
        showToast("Need at least 2 classes.", "error");
        return;
    }

    var allHaveImages = state.classes.every(function (c) { return c.images.length > 0; });
    if (!allHaveImages) {
        showToast("Every class needs at least 1 image.", "error");
        return;
    }

    // Check auth
    if (!accessToken) {
        showToast("Please sign in with Google first.", "warning");
        handleSignIn();
        return;
    }

    // Start the upload flow
    doUploadAndCreateNotebook();
}

async function doUploadAndCreateNotebook() {
    var trainBtn = document.getElementById("train-btn");
    trainBtn.disabled = true;
    trainBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Working...';

    showProgress("Creating project folder on Drive...", 5);

    try {
        // 1. Create root folder
        var projectName = "TeachableMachine_" + Date.now();
        var rootFolder = await createDriveFolder(projectName);
        state.driveFolderId = rootFolder.id;
        showProgress("Created project folder.", 10);

        // 2. Create images folder
        var imagesFolder = await createDriveFolder("images", rootFolder.id);
        showProgress("Uploading images...", 15);

        // 3. Create class subfolders and upload images
        var totalImages = state.classes.reduce(function (sum, c) { return sum + c.images.length; }, 0);
        var uploadedCount = 0;

        for (var i = 0; i < state.classes.length; i++) {
            var cls = state.classes[i];
            var classFolder = await createDriveFolder(cls.name, imagesFolder.id);

            for (var j = 0; j < cls.images.length; j++) {
                var img = cls.images[j];
                await uploadFileToDrive(img.file, classFolder.id, img.name, img.file.type);
                uploadedCount++;
                var pct = 15 + Math.round((uploadedCount / totalImages) * 65);
                showProgress("Uploading: " + uploadedCount + "/" + totalImages + " images...", pct);
            }
        }

        showProgress("Generating training notebook...", 85);

        // 4. Generate notebook
        var config = {
            classes: state.classes.map(function (c) { return { name: c.name }; }),
            epochs: parseInt(document.getElementById("epochs-input").value) || 50,
            batchSize: parseInt(document.getElementById("batch-size-input").value) || 16,
            lr: parseFloat(document.getElementById("lr-input").value) || 0.001,
            drivePath: projectName,
        };

        var notebook = generateNotebook(config);
        var notebookBlob = new Blob([JSON.stringify(notebook)], { type: "application/json" });

        var nbResult = await uploadFileToDrive(notebookBlob, rootFolder.id, "train_model.ipynb", "application/json");
        state.notebookFileId = nbResult.id;

        showProgress("Done!", 100);

        // 5. Update UI
        var colabUrl = "https://colab.research.google.com/drive/" + nbResult.id;
        document.getElementById("colab-link").href = colabUrl;
        document.getElementById("preview-placeholder").classList.add("hidden");
        document.getElementById("preview-result").classList.remove("hidden");

        var exportBtn = document.getElementById("export-btn");
        exportBtn.disabled = false;

        showToast("Notebook ready! Open it in Colab to start training.", "success");

    } catch (err) {
        showToast("Error: " + err.message, "error");
        console.error(err);
    } finally {
        hideProgress();
        trainBtn.disabled = false;
        trainBtn.innerHTML = '<i class="fa-solid fa-play"></i> Train Model';
        updateTrainButton();
    }
}

// ============================================================
// EXPORT / DOWNLOAD MODEL
// ============================================================
function exportModel() {
    if (!state.driveFolderId) {
        showToast("No training session found. Train first.", "warning");
        return;
    }
    // Open Drive folder directly
    var driveUrl = "https://drive.google.com/drive/folders/" + state.driveFolderId;
    window.open(driveUrl, "_blank");
}

async function checkForTrainedModel() {
    if (!accessToken || !state.driveFolderId) {
        showToast("Sign in and train first.", "warning");
        return;
    }

    var checkBtn = document.getElementById("check-model-btn");
    var icon = checkBtn.querySelector("i");
    checkBtn.disabled = true;
    icon.classList.add("spinning");
    checkBtn.innerHTML = '<i class="fa-solid fa-rotate spinning"></i> Searching Drive...';

    // Hide previous results
    document.getElementById("download-section").classList.add("hidden");
    document.getElementById("model-not-found").classList.add("hidden");

    try {
        // Recursively search for model files in the project folder
        var files = await listDriveFilesRecursive(state.driveFolderId);

        // Filter for model artifacts
        var modelFiles = files.filter(function (f) {
            var name = f.name.toLowerCase();
            return name === "model.tflite" ||
                   name === "labels.txt" ||
                   name.endsWith(".h5") ||
                   name.endsWith(".keras") ||
                   name === "saved_model.pb" ||
                   name.endsWith(".tflite");
        });

        if (modelFiles.length === 0) {
            document.getElementById("model-not-found").classList.remove("hidden");
            showToast("Model not found yet. Run all cells in Colab first.", "warning");
        } else {
            renderDownloadButtons(modelFiles);
            document.getElementById("download-section").classList.remove("hidden");
            showToast("Found " + modelFiles.length + " model file(s)!", "success");

            // Enable export button
            var exportBtn = document.getElementById("export-btn");
            exportBtn.disabled = false;
        }
    } catch (err) {
        showToast("Error searching Drive: " + err.message, "error");
        console.error(err);
    } finally {
        checkBtn.disabled = false;
        checkBtn.innerHTML = '<i class="fa-solid fa-rotate"></i> Check for Trained Model';
    }
}

async function listDriveFilesRecursive(folderId) {
    var allFiles = [];
    var query = "'" + folderId + "' in parents and trashed = false";
    var url = "https://www.googleapis.com/drive/v3/files?q=" + encodeURIComponent(query) + "&fields=files(id,name,mimeType,size)&pageSize=100";

    var response = await fetch(url, {
        headers: { "Authorization": "Bearer " + accessToken }
    });

    if (!response.ok) throw new Error("Drive list error: " + response.status);
    var data = await response.json();
    var items = data.files || [];

    for (var i = 0; i < items.length; i++) {
        var item = items[i];
        if (item.mimeType === "application/vnd.google-apps.folder") {
            // Recurse into subfolders
            var subFiles = await listDriveFilesRecursive(item.id);
            allFiles = allFiles.concat(subFiles);
        } else {
            allFiles.push(item);
        }
    }

    return allFiles;
}

function renderDownloadButtons(files) {
    var container = document.getElementById("download-buttons");
    container.innerHTML = "";

    var iconMap = {
        "tflite": "fa-microchip",
        "txt": "fa-file-lines",
        "h5": "fa-database",
        "keras": "fa-database",
        "pb": "fa-cube",
    };

    files.forEach(function (file) {
        var ext = file.name.split(".").pop().toLowerCase();
        var iconClass = iconMap[ext] || "fa-file";

        var btn = document.createElement("button");
        btn.className = "download-file-btn";
        btn.innerHTML =
            '<i class="fa-solid ' + iconClass + '"></i>' +
            '<span class="file-name">' + file.name + '</span>' +
            '<span class="file-badge">' + ext.toUpperCase() + '</span>';

        btn.addEventListener("click", function () {
            downloadFileFromDrive(file.id, file.name);
        });

        container.appendChild(btn);
    });
}

async function downloadFileFromDrive(fileId, fileName) {
    showToast("Downloading " + fileName + "...", "info");

    try {
        var url = "https://www.googleapis.com/drive/v3/files/" + fileId + "?alt=media";
        var response = await fetch(url, {
            headers: { "Authorization": "Bearer " + accessToken }
        });

        if (!response.ok) throw new Error("Download failed: " + response.status);

        var blob = await response.blob();

        // Trigger browser download
        var a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(a.href);

        showToast(fileName + " downloaded!", "success");
    } catch (err) {
        showToast("Download error: " + err.message, "error");
        console.error(err);
    }
}

// ============================================================
// UI HELPERS
// ============================================================
function showToast(message, type) {
    type = type || "info";
    var container = document.getElementById("toast-container");
    var toast = document.createElement("div");
    toast.className = "toast " + type;

    var icons = { success: "circle-check", error: "circle-xmark", warning: "triangle-exclamation", info: "circle-info" };
    toast.innerHTML = '<i class="fa-solid fa-' + (icons[type] || "circle-info") + '"></i> ' + message;

    container.appendChild(toast);
    setTimeout(function () { toast.remove(); }, 3500);
}

function showProgress(message, percent) {
    var overlay = document.getElementById("progress-overlay");
    overlay.classList.remove("hidden");
    document.getElementById("progress-message").textContent = message;
    document.getElementById("progress-bar").style.width = percent + "%";
}

function hideProgress() {
    document.getElementById("progress-overlay").classList.add("hidden");
}

