import streamlit as st
import tensorflow as tf
from tensorflow.keras.models import Sequential
from tensorflow.keras.layers import Dense, GlobalAveragePooling2D, Dropout
from tensorflow.keras.applications import MobileNetV2
from tensorflow.keras.optimizers import Adam
from tensorflow.keras.utils import to_categorical
import numpy as np
from PIL import Image
import io
import time
import os

st.set_page_config(page_title="Teachable Machine", page_icon="🧠", layout="wide")

# Inject custom CSS for a premium look
st.markdown("""
<style>
    .stApp {
        background-color: #f0f2f5;
    }
    div[data-testid="stSidebar"] {
        background-color: #ffffff;
        border-right: 1px solid #e0e0e0;
    }
    .class-header {
        font-size: 1.2rem;
        font-weight: 600;
        color: #4285f4;
        margin-bottom: 10px;
    }
</style>
""", unsafe_allow_html=True)

st.title("🧠 Teachable Machine")
st.markdown("Train custom machine learning models directly in your browser using Python and Streamlit.")

# ==========================================
# STATE INITIALIZATION
# ==========================================
if "classes" not in st.session_state:
    # Each class has a 'name' and a list of 'images' (PIL Images)
    st.session_state.classes = [
        {"name": "Class 1", "images": []},
        {"name": "Class 2", "images": []}
    ]

if "model_trained" not in st.session_state:
    st.session_state.model_trained = False
if "model_path" not in st.session_state:
    st.session_state.model_path = ""
if "labels_path" not in st.session_state:
    st.session_state.labels_path = ""

# ==========================================
# HELPER FUNCTIONS
# ==========================================
def add_class():
    class_num = len(st.session_state.classes) + 1
    st.session_state.classes.append({"name": f"Class {class_num}", "images": []})

def remove_class(index):
    if len(st.session_state.classes) > 2:
        st.session_state.classes.pop(index)
    else:
        st.warning("You must have at least 2 classes to train a model.")

def preprocess_image(img, target_size=(224, 224)):
    img = img.resize(target_size)
    img_array = np.array(img)
    # Ensure RGB
    if len(img_array.shape) == 2:
        img_array = np.stack((img_array,)*3, axis=-1)
    elif img_array.shape[2] == 4:
        img_array = img_array[:, :, :3]
    
    # Normalize for MobileNetV2 (-1 to 1)
    img_array = tf.keras.applications.mobilenet_v2.preprocess_input(img_array)
    return img_array

# ==========================================
# UI LAYOUT
# ==========================================
col1, col2 = st.columns([1.5, 1])

with col1:
    st.subheader("Data Collection")
    
    # Dynamic grid of classes
    for i, cls in enumerate(st.session_state.classes):
        with st.container():
            st.markdown(f"<div class='class-header'>{cls['name']}</div>", unsafe_allow_html=True)
            
            c1, c2 = st.columns([3, 1])
            with c1:
                new_name = st.text_input("Class Name", value=cls['name'], key=f"name_{i}", label_visibility="collapsed")
                st.session_state.classes[i]['name'] = new_name
            with c2:
                if st.button("🗑️ Remove", key=f"del_{i}"):
                    remove_class(i)
                    st.rerun()
            
            # File Uploaders
            uploaded_files = st.file_uploader(f"Upload Images for {new_name}", type=["png", "jpg", "jpeg"], accept_multiple_files=True, key=f"up_{i}")
            if uploaded_files:
                for file in uploaded_files:
                    try:
                        image = Image.open(file)
                        st.session_state.classes[i]['images'].append(image)
                    except Exception as e:
                        st.error(f"Error loading {file.name}")
            
            # Camera Input Option
            with st.expander(f"📸 Use Webcam for {new_name}"):
                cam_img = st.camera_input("Take a picture", key=f"cam_{i}")
                if cam_img:
                    image = Image.open(cam_img)
                    st.session_state.classes[i]['images'].append(image)
                    st.success("Image captured!")

            st.write(f"**{len(st.session_state.classes[i]['images'])} image(s)** collected.")
            st.divider()

    st.button("➕ Add a class", on_click=add_class)

with col2:
    st.subheader("Training Options")
    with st.expander("⚙️ Advanced Settings", expanded=True):
        epochs = st.number_input("Epochs", min_value=1, max_value=500, value=50)
        batch_size = st.selectbox("Batch Size", options=[8, 16, 32, 64], index=1)
        learning_rate = st.number_input("Learning Rate", min_value=0.0001, max_value=0.1, value=0.001, step=0.0001, format="%.4f")
    
    st.subheader("Train Model")
    
    # Check if we have enough data
    can_train = True
    for cls in st.session_state.classes:
        if len(cls['images']) == 0:
            can_train = False
            break
            
    if not can_train:
        st.warning("Please add at least 1 image to all classes before training.")
    
    if st.button("🚀 Train Model", disabled=not can_train, type="primary", use_container_width=True):
        st.session_state.model_trained = False
        
        # Prepare Data
        with st.spinner("Preparing dataset..."):
            X = []
            y = []
            class_names = []
            for idx, cls in enumerate(st.session_state.classes):
                class_names.append(cls['name'])
                for img in cls['images']:
                    processed_img = preprocess_image(img)
                    X.append(processed_img)
                    y.append(idx)
            
            X = np.array(X)
            y = to_categorical(np.array(y), num_classes=len(class_names))
            
            st.write(f"Total samples: {len(X)}")
            
        # Build Model (Transfer Learning with MobileNetV2)
        with st.spinner("Building model architecture..."):
            base_model = MobileNetV2(input_shape=(224, 224, 3), include_top=False, weights='imagenet')
            base_model.trainable = False  # Freeze base model
            
            model = Sequential([
                base_model,
                GlobalAveragePooling2D(),
                Dropout(0.2),
                Dense(len(class_names), activation='softmax')
            ])
            
            model.compile(
                optimizer=Adam(learning_rate=learning_rate),
                loss='categorical_crossentropy',
                metrics=['accuracy']
            )
            
        # Train Model
        st.info("Training started. This might take a minute depending on your hardware...")
        progress_bar = st.progress(0)
        status_text = st.empty()
        
        # Custom callback to update Streamlit UI
        class StreamlitCallback(tf.keras.callbacks.Callback):
            def on_epoch_end(self, epoch, logs=None):
                progress = (epoch + 1) / epochs
                progress_bar.progress(progress)
                status_text.text(f"Epoch {epoch+1}/{epochs} - Loss: {logs['loss']:.4f} - Acc: {logs['accuracy']:.4f}")
        
        try:
            model.fit(
                X, y,
                epochs=epochs,
                batch_size=batch_size,
                callbacks=[StreamlitCallback()],
                verbose=0
            )
            
            # Save Model
            with st.spinner("Saving model..."):
                model_filename = "model.h5"
                labels_filename = "labels.txt"
                
                model.save(model_filename)
                with open(labels_filename, "w") as f:
                    for name in class_names:
                        f.write(f"{name}\n")
                        
                st.session_state.model_path = model_filename
                st.session_state.labels_path = labels_filename
                st.session_state.model_trained = True
                
            st.success("🎉 Training Complete!")
            
        except Exception as e:
            st.error(f"Training failed: {str(e)}")

# ==========================================
# EXPORT SECTION
# ==========================================
if st.session_state.model_trained:
    st.divider()
    st.subheader("💾 Export Model")
    st.success("Your model is ready for download!")
    
    col_a, col_b = st.columns(2)
    with col_a:
        with open(st.session_state.model_path, "rb") as file:
            st.download_button(
                label="📥 Download Model (model.h5)",
                data=file,
                file_name="model.h5",
                mime="application/octet-stream",
                use_container_width=True
            )
    with col_b:
        with open(st.session_state.labels_path, "r") as file:
            st.download_button(
                label="📝 Download Labels (labels.txt)",
                data=file,
                file_name="labels.txt",
                mime="text/plain",
                use_container_width=True
            )

# ==========================================
# TESTING SECTION
# ==========================================
if st.session_state.model_trained:
    st.divider()
    st.subheader("🔍 Test Model")
    st.markdown("Test your trained model with new images.")
    
    test_col1, test_col2 = st.columns(2)
    
    with test_col1:
        test_file = st.file_uploader("Upload Test Image", type=["png", "jpg", "jpeg"])
        test_cam = st.camera_input("Or take a picture to test")
        
        test_image = None
        if test_file:
            test_image = Image.open(test_file)
        elif test_cam:
            test_image = Image.open(test_cam)
            
    with test_col2:
        if test_image:
            st.image(test_image, caption="Test Image", use_column_width=True)
            
            with st.spinner("Predicting..."):
                try:
                    # Load model and labels
                    model = tf.keras.models.load_model(st.session_state.model_path)
                    with open(st.session_state.labels_path, "r") as f:
                        labels = [line.strip() for line in f.readlines()]
                        
                    # Preprocess and predict
                    processed = preprocess_image(test_image)
                    processed = np.expand_dims(processed, axis=0) # Add batch dimension
                    
                    predictions = model.predict(processed)[0]
                    
                    # Display results
                    st.markdown("### Results")
                    for i, prob in enumerate(predictions):
                        st.write(f"**{labels[i]}**: {prob*100:.2f}%")
                        st.progress(float(prob))
                        
                    best_idx = np.argmax(predictions)
                    st.success(f"Prediction: **{labels[best_idx]}** ({predictions[best_idx]*100:.2f}%)")
                    
                except Exception as e:
                    st.error(f"Error during prediction: {e}")
